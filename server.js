const express = require("express")
const http = require("http")
const { Server } = require("socket.io")
const cors = require("cors")

const app = express()
app.use(cors({
  origin: "*",
  methods: ["GET", "POST"]
}))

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
server.listen(PORT, () => {
  console.log("Server running on port", PORT)
})