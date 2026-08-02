const express = require("express")
const http = require("http")
const { Server } = require("socket.io")
const cors = require("cors")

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

let waitingUser = null

io.on("connection", (socket) => {
  console.log("User connected:", socket.id)

  socket.on("findStranger", () => {
    if (waitingUser && waitingUser.id !== socket.id) {
      const stranger = waitingUser
      waitingUser = null
      const room = socket.id + "#" + stranger.id
      socket.join(room)
      stranger.join(room)
      socket.emit("matched", { room, isInitiator: true })
      stranger.emit("matched", { room, isInitiator: false })
      console.log("Matched:", socket.id, "with", stranger.id)
    } else {
      waitingUser = socket
      socket.emit("waiting")
      console.log("Waiting:", socket.id)
    }
  })

  socket.on("signal", ({ room, data }) => {
    socket.to(room).emit("signal", { data })
  })

  socket.on("message", ({ room, text }) => {
    socket.to(room).emit("message", { text })
  })

  socket.on("disconnect", () => {
    console.log("User disconnected:", socket.id)
    if (waitingUser && waitingUser.id === socket.id) {
      waitingUser = null
    }
  })

  socket.on("skip", ({ room }) => {
    socket.to(room).emit("strangerLeft")
    socket.leave(room)
    waitingUser = socket
    socket.emit("waiting")
  })
})

const PORT = process.env.PORT || 3001
server.listen(PORT, "0.0.0.0", () => {
  console.log("Server running on port", PORT)
})