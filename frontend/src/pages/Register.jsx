import { useState } from 'react'
import { Link, Navigate, useNavigate } from 'react-router-dom'
import { AlertCircle, Loader2, UserPlus } from 'lucide-react'
import { useAuth } from '../context/AuthContext'

export default function Register() {
  const { user, loading: authLoading, register } = useAuth()
  const navigate = useNavigate()
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  if (!authLoading && user) {
    const pendingInviteToken = sessionStorage.getItem('pending_invite_token')
    return <Navigate to={pendingInviteToken ? `/invite/${pendingInviteToken}` : '/'} replace />
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    setError('')
    setSubmitting(true)

    try {
      await register(name.trim(), email.trim(), password)
      const pendingInviteToken = sessionStorage.getItem('pending_invite_token')
      navigate(pendingInviteToken ? `/invite/${pendingInviteToken}` : '/', { replace: true })
    } catch (err) {
      setError(err.response?.data?.detail || 'Registration failed. Please try again.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#F7F5F0] px-4 text-[#171719] dark:bg-[#0B0B0D] dark:text-zinc-100">
      <div className="w-full max-w-md rounded-2xl border border-[#E8E3D9] bg-[#FFFFFF] p-8 shadow-sm dark:border-[#26262C] dark:bg-[#17171B] dark:shadow-xl">
        <div className="mb-6 flex items-center gap-2.5">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#171719] text-xs font-bold text-[#F7F5F0] dark:bg-indigo-600 dark:text-white">
            T
          </div>
          <span className="text-lg font-semibold tracking-tight text-[#171719] dark:text-zinc-100">
            TeamX
          </span>
          <span className="text-xs text-[#8A8378] dark:text-zinc-500">AI Team OS</span>
        </div>

        <h1 className="text-xl font-semibold text-[#171719] dark:text-zinc-100">
          Create your account
        </h1>
        <p className="mt-1 text-sm text-[#57534E] dark:text-zinc-400">
          Get started with TeamX workspaces and channels.
        </p>

        {error && (
          <div className="mt-4 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          <div>
            <label htmlFor="name" className="block text-xs font-medium text-[#27272A] dark:text-zinc-300">
              Full name
            </label>
            <input
              id="name"
              type="text"
              required
              autoComplete="name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Alex Rivera"
              className="mt-1.5 w-full rounded-lg border border-[#D8D1C5] bg-[#FFFFFF] px-3.5 py-2.5 text-sm text-[#171719] placeholder-[#8A8378] outline-none transition focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 dark:border-[#26262C] dark:bg-[#121215] dark:text-zinc-100 dark:placeholder-zinc-500"
            />
          </div>

          <div>
            <label htmlFor="email" className="block text-xs font-medium text-[#27272A] dark:text-zinc-300">
              Email
            </label>
            <input
              id="email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@company.com"
              className="mt-1.5 w-full rounded-lg border border-[#D8D1C5] bg-[#FFFFFF] px-3.5 py-2.5 text-sm text-[#171719] placeholder-[#8A8378] outline-none transition focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 dark:border-[#26262C] dark:bg-[#121215] dark:text-zinc-100 dark:placeholder-zinc-500"
            />
          </div>

          <div>
            <label
              htmlFor="password"
              className="block text-xs font-medium text-[#27272A] dark:text-zinc-300"
            >
              Password
            </label>
            <input
              id="password"
              type="password"
              required
              minLength={6}
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="At least 6 characters"
              className="mt-1.5 w-full rounded-lg border border-[#D8D1C5] bg-[#FFFFFF] px-3.5 py-2.5 text-sm text-[#171719] placeholder-[#8A8378] outline-none transition focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 dark:border-[#26262C] dark:bg-[#121215] dark:text-zinc-100 dark:placeholder-zinc-500"
            />
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#171719] px-4 py-2.5 text-sm font-medium text-[#F7F5F0] transition hover:bg-[#27272A] disabled:cursor-not-allowed disabled:opacity-60 dark:bg-indigo-600 dark:text-white dark:hover:bg-indigo-500"
          >
            {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserPlus className="h-4 w-4" />}
            {submitting ? 'Creating account...' : 'Create account'}
          </button>
        </form>

        <p className="mt-6 text-center text-sm text-[#57534E] dark:text-zinc-400">
          Already have an account?{' '}
          <Link
            to="/login"
            className="font-medium text-indigo-600 hover:text-indigo-700 dark:text-indigo-400 dark:hover:text-indigo-300"
          >
            Sign in
          </Link>
        </p>
      </div>
    </div>
  )
}
