const express = require("express")
const http = require("http")
const { Server } = require("socket.io")
const cors = require("cors")

const app = express()
app.use(cors())

const server = http.createServer(app)
const io = new Server(server, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"]
  }
})

// Waiting queue — holds users looking for a match
let waitingUser = null

io.on("connection", (socket) => {
  console.log("User connected:", socket.id)

  // When a user clicks Start
  socket.on("findStranger", () => {
    if (waitingUser && waitingUser.id !== socket.id) {
      // Match found — pair them together
      const stranger = waitingUser
      waitingUser = null

      // Create a room for the two users
      const room = socket.id + "#" + stranger.id
      socket.join(room)
      stranger.join(room)

      // Tell both users they are connected
      socket.emit("matched", { room, isInitiator: true })
      stranger.emit("matched", { room, isInitiator: false })

      console.log("Matched:", socket.id, "with", stranger.id)
    } else {
      // No one waiting — add this user to the queue
      waitingUser = socket
      socket.emit("waiting")
      console.log("Waiting:", socket.id)
    }
  })

  // Relay WebRTC signaling messages between paired users
  socket.on("signal", ({ room, data }) => {
    socket.to(room).emit("signal", { data })
  })

  // Relay chat messages between paired users
  socket.on("message", ({ room, text }) => {
    socket.to(room).emit("message", { text })
  })

  // When a user disconnects or skips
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

const PORT = 3001
server.listen(PORT, () => {
  console.log("Server running on port", PORT)
})