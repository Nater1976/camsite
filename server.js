const express = require("express")
const http = require("http")
const { Server } = require("socket.io")
const cors = require("cors")
const { createClient } = require("@supabase/supabase-js")

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_KEY
)

const app = express()
app.use(cors({
  origin: "*",
  methods: ["GET", "POST"]
}))

app.get("/turn-credentials", async (req, res) => {
  const fallback = { iceServers: [{ urls: "stun:stun.l.google.com:19302" }] }
  try {
    const meteredResponse = await fetch(
      `https://camsitefresh.metered.live/api/v1/turn/credential?secretKey=${process.env.METERED_SECRET_KEY}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ label: "camsite-call" })
      }
    )
    if (!meteredResponse.ok) throw new Error("Metered request failed: " + meteredResponse.status)
    const { username, password } = await meteredResponse.json()
    res.json({
      iceServers: [
        { urls: "stun:stun.l.google.com:19302" },
        { urls: "turn:global.relay.metered.ca:80", username, credential: password },
        { urls: "turn:global.relay.metered.ca:80?transport=tcp", username, credential: password },
        { urls: "turn:global.relay.metered.ca:443", username, credential: password },
        { urls: "turn:global.relay.metered.ca:443?transport=tcp", username, credential: password }
      ]
    })
  } catch (err) {
    console.error("Failed to fetch TURN credentials:", err.message)
    res.json(fallback)
  }
})

const server = http.createServer(app)
const io = new Server(server, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"],
    credentials: false
  },
  transports: ["websocket", "polling"]
})

// Two separate waiting lines so people are only matched with others in the same pool
const waiting = { visible: null, hidden: null }

// Per-device (not per-account, since there are no logins yet) face-visibility history.
// Saved in Supabase now, so it survives server restarts/redeploys instead of resetting.
const HIDDEN_STREAK_TO_ENTER = 5   // connections hiding face in a row before moving to the hidden pool
const VISIBLE_STREAK_TO_RETURN = 12 // connections showing face in a row before moving back to visible

async function getPool(deviceId) {
  if (!deviceId) return "visible"
  const { data, error } = await supabase
    .from("device_stats")
    .select("pool")
    .eq("device_id", deviceId)
    .maybeSingle()
  if (error) console.error("getPool error:", error.message)
  return data?.pool || "visible"
}

async function getStats(deviceId) {
  const { data, error } = await supabase
    .from("device_stats")
    .select("*")
    .eq("device_id", deviceId)
    .maybeSingle()
  if (error) console.error("getStats error:", error.message)
  return data || { device_id: deviceId, pool: "visible", hidden_streak: 0, visible_streak: 0 }
}

async function saveStats(stats) {
  const { error } = await supabase.from("device_stats").upsert(stats)
  if (error) console.error("saveStats error:", error.message)
}

io.on("connection", (socket) => {
  console.log("User connected:", socket.id)

  socket.on("findStranger", async ({ deviceId } = {}) => {
    socket.deviceId = deviceId
    const pool = await getPool(deviceId)
    const candidate = waiting[pool]
    if (candidate && candidate.id !== socket.id) {
      waiting[pool] = null
      const stranger = candidate
      const room = socket.id + "#" + stranger.id
      socket.join(room)
      stranger.join(room)
      socket.emit("matched", { room, isInitiator: true })
      stranger.emit("matched", { room, isInitiator: false })
      console.log("Matched:", socket.id, "with", stranger.id, "in pool:", pool)
    } else {
      waiting[pool] = socket
      socket.emit("waiting")
      console.log("Waiting:", socket.id, "in pool:", pool)
    }
  })

  socket.on("signal", ({ room, data }) => {
    socket.to(room).emit("signal", { data })
  })

  socket.on("message", ({ room, text }) => {
    socket.to(room).emit("message", { text })
  })

  socket.on("callEnded", async ({ deviceId, faceVisible }) => {
    if (!deviceId) return
    const stats = await getStats(deviceId)
    if (faceVisible) {
      stats.visible_streak += 1
      stats.hidden_streak = 0
      if (stats.pool === "hidden" && stats.visible_streak >= VISIBLE_STREAK_TO_RETURN) {
        stats.pool = "visible"
        stats.visible_streak = 0
      }
    } else {
      stats.hidden_streak += 1
      stats.visible_streak = 0
      if (stats.pool === "visible" && stats.hidden_streak >= HIDDEN_STREAK_TO_ENTER) {
        stats.pool = "hidden"
        stats.hidden_streak = 0
      }
    }
    await saveStats(stats)
    console.log(`Device ${deviceId} -> pool: ${stats.pool} (visibleStreak: ${stats.visible_streak}, hiddenStreak: ${stats.hidden_streak})`)
  })

  socket.on("disconnect", () => {
    console.log("User disconnected:", socket.id)
    if (waiting.visible && waiting.visible.id === socket.id) waiting.visible = null
    if (waiting.hidden && waiting.hidden.id === socket.id) waiting.hidden = null
  })

  socket.on("skip", async ({ room }) => {
    socket.to(room).emit("strangerLeft")
    socket.leave(room)
    const pool = await getPool(socket.deviceId)
    waiting[pool] = socket
    socket.emit("waiting")
  })
})

const PORT = process.env.PORT || 3001
server.listen(PORT, "0.0.0.0", () => {
  console.log("Server running on port", PORT)
})