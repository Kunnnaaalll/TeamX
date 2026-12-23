const FALLBACK_API_URL = 'http://localhost:8000'

function normalizeBaseUrl(url, fallback) {
  const value = typeof url === 'string' ? url.trim() : ''
  return (value || fallback).replace(/\/+$/, '')
}

export const API_BASE_URL = normalizeBaseUrl(
  import.meta.env.VITE_API_URL,
  FALLBACK_API_URL,
)

export const SOCKET_URL = normalizeBaseUrl(
  import.meta.env.VITE_SOCKET_URL,
  API_BASE_URL,
)
