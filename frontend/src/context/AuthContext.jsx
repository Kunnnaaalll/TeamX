import { createContext, useCallback, useContext, useEffect, useState } from 'react'
import axios from 'axios'
import { API_BASE_URL } from '../lib/config'
import { disconnectSocket } from '../lib/socket'

const TOKEN_STORAGE_KEY = 'teamx_token'

axios.defaults.baseURL = API_BASE_URL

const AuthContext = createContext(null)

function setAuthHeader(token) {
  if (token) {
    axios.defaults.headers.common.Authorization = `Bearer ${token}`
  } else {
    delete axios.defaults.headers.common.Authorization
  }
}

export function AuthProvider({ children }) {
  const [token, setToken] = useState(() => {
    const saved = localStorage.getItem(TOKEN_STORAGE_KEY)
    if (saved) {
      setAuthHeader(saved)
    }
    return saved
  })
  const [user, setUser] = useState(null)
  const [loading, setLoading] = useState(() => Boolean(localStorage.getItem(TOKEN_STORAGE_KEY)))

  useEffect(() => {
    const saved = localStorage.getItem(TOKEN_STORAGE_KEY)
    if (!saved) return

    let active = true
    setAuthHeader(saved)

    axios
      .get('/api/auth/me')
      .then((res) => {
        if (!active) return
        setUser(res.data)
      })
      .catch(() => {
        if (!active) return
        localStorage.removeItem(TOKEN_STORAGE_KEY)
        setAuthHeader(null)
        setToken(null)
        setUser(null)
      })
      .finally(() => {
        if (!active) return
        setLoading(false)
      })

    return () => {
      active = false
    }
  }, [])

  const login = async (email, password) => {
    const res = await axios.post('/api/auth/login', { email, password })
    const { token: nextToken, user: nextUser } = res.data
    localStorage.setItem(TOKEN_STORAGE_KEY, nextToken)
    setAuthHeader(nextToken)
    setToken(nextToken)
    setUser(nextUser)
    setLoading(false)
    return nextUser
  }

  const register = async (name, email, password) => {
    const res = await axios.post('/api/auth/register', { name, email, password })
    const { token: nextToken, user: nextUser } = res.data
    localStorage.setItem(TOKEN_STORAGE_KEY, nextToken)
    setAuthHeader(nextToken)
    setToken(nextToken)
    setUser(nextUser)
    setLoading(false)
    return nextUser
  }

  const logout = () => {
    disconnectSocket()
    localStorage.removeItem(TOKEN_STORAGE_KEY)
    setAuthHeader(null)
    setToken(null)
    setUser(null)
    setLoading(false)
  }

  const updateUser = useCallback((patch) => {
    if (!patch || typeof patch !== 'object') return
    setUser((prev) => {
      if (!prev) return prev
      return {
        ...prev,
        ...patch,
        id: prev.id,
      }
    })
  }, [])

  return (
    <AuthContext.Provider value={{ user, token, loading, login, register, logout, updateUser }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) {
    throw new Error('useAuth must be used within an AuthProvider')
  }
  return ctx
}
