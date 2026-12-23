import { io } from 'socket.io-client'
import { SOCKET_URL } from './config'

const TOKEN_STORAGE_KEY = 'teamx_token'

let socket = null

export function getSocket() {
  const token = localStorage.getItem(TOKEN_STORAGE_KEY)
  if (!socket) {
    socket = io(SOCKET_URL, {
      auth: { token },
      autoConnect: false,
    })
  } else {
    socket.auth = { token }
  }
  return socket
}

export function connectSocket() {
  const client = getSocket()
  if (!client.connected) {
    client.connect()
  }
  return client
}

export function disconnectSocket() {
  if (socket) {
    socket.disconnect()
    socket = null
  }
}
