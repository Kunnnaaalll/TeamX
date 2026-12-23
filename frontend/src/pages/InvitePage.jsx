import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import axios from 'axios'
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Layers,
  Loader2,
  LogIn,
  ShieldCheck,
  UserPlus,
} from 'lucide-react'
import { useAuth } from '../context/AuthContext'

const PENDING_INVITE_KEY = 'pending_invite_token'
const ACTIVE_WS_STORAGE_KEY = 'teamx_active_workspace'

function getInvalidReason(invite, notFound) {
  if (notFound || !invite) return 'Invite not found'
  if (invite.revoked) return 'Invite link revoked'
  if (invite.is_expired) return 'Invite link expired'
  if (invite.is_full) return 'Invite link reached its usage limit'
  return 'This invite link is no longer valid'
}

export default function InvitePage() {
  const { token } = useParams()
  const navigate = useNavigate()
  const { user, loading: authLoading } = useAuth()

  const [invite, setInvite] = useState(null)
  const [loading, setLoading] = useState(true)
  const [notFound, setNotFound] = useState(false)
  const [error, setError] = useState('')
  const [accepting, setAccepting] = useState(false)

  useEffect(() => {
    if (!token) return
    let active = true

    axios
      .get(`/api/invites/${encodeURIComponent(token)}`)
      .then((res) => {
        if (!active) return
        setInvite(res.data)
        setNotFound(false)
      })
      .catch((err) => {
        if (!active) return
        if (err.response?.status === 404) {
          setNotFound(true)
        } else {
          setError(err.response?.data?.detail || 'Unable to load invite details.')
        }
      })
      .finally(() => {
        if (!active) return
        setLoading(false)
      })

    return () => {
      active = false
    }
  }, [token])

  // Persist pending token when an unauthenticated user lands on a valid invite link
  useEffect(() => {
    if (!authLoading && !user && invite?.is_valid && token) {
      sessionStorage.setItem(PENDING_INVITE_KEY, token)
    }
  }, [authLoading, user, invite?.is_valid, token])

  const handleAuthRedirect = (targetPath) => {
    if (token) {
      sessionStorage.setItem(PENDING_INVITE_KEY, token)
    }
    navigate(targetPath)
  }

  const handleJoinWorkspace = async () => {
    if (!token || accepting) return
    setAccepting(true)
    setError('')

    try {
      const res = await axios.post(`/api/invites/${encodeURIComponent(token)}/accept`)
      sessionStorage.removeItem(PENDING_INVITE_KEY)
      if (res.data?.workspace_id) {
        localStorage.setItem(ACTIVE_WS_STORAGE_KEY, res.data.workspace_id)
      }
      navigate('/', { replace: true })
    } catch (err) {
      setError(err.response?.data?.detail || 'Failed to accept workspace invite.')
    } finally {
      setAccepting(false)
    }
  }

  const isInvalid = notFound || (invite && !invite.is_valid)

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#F7F5F0] px-4 text-[#171719] dark:bg-[#0B0B0D] dark:text-zinc-100">
      <div className="w-full max-w-md rounded-2xl border border-[#E8E3D9] bg-[#FFFFFF] p-8 shadow-sm dark:border-[#26262C] dark:bg-[#17171B] dark:shadow-2xl">
        <div className="mb-6 flex items-center gap-2.5">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#171719] text-xs font-bold text-[#F7F5F0] dark:bg-indigo-600 dark:text-white">
            T
          </div>
          <span className="text-lg font-semibold tracking-tight text-[#171719] dark:text-zinc-100">
            TeamX
          </span>
          <span className="text-xs text-[#8A8378] dark:text-zinc-500">Workspace Invite</span>
        </div>

        {loading || authLoading ? (
          <div className="flex flex-col items-center justify-center py-10 text-center">
            <Loader2 className="h-6 w-6 animate-spin text-indigo-600 dark:text-indigo-400" />
            <p className="mt-3 text-sm text-[#57534E] dark:text-zinc-400">Checking invite link...</p>
          </div>
        ) : isInvalid ? (
          <div className="text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-red-50 text-red-600 ring-1 ring-red-200 dark:bg-red-500/10 dark:text-red-400 dark:ring-red-500/20">
              <AlertCircle className="h-6 w-6" />
            </div>
            <h1 className="mt-4 text-lg font-semibold text-[#171719] dark:text-zinc-100">
              {getInvalidReason(invite, notFound)}
            </h1>
            <p className="mt-1.5 text-sm text-[#57534E] dark:text-zinc-400">
              Ask a workspace owner or admin for a fresh invite link.
            </p>
            <Link
              to="/"
              className="mt-6 inline-flex items-center gap-1.5 rounded-lg border border-[#E8E3D9] bg-[#FAF8F5] px-4 py-2 text-xs font-medium text-[#27272A] transition hover:bg-[#EDE8DF] dark:border-transparent dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to TeamX
            </Link>
          </div>
        ) : error && !invite ? (
          <div className="text-center">
            <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-left text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
            <Link
              to="/"
              className="mt-5 inline-flex items-center gap-1.5 rounded-lg border border-[#E8E3D9] bg-[#FAF8F5] px-4 py-2 text-xs font-medium text-[#27272A] transition hover:bg-[#EDE8DF] dark:border-transparent dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to TeamX
            </Link>
          </div>
        ) : invite ? (
          <div>
            <div className="flex items-center gap-3 rounded-xl border border-[#E8E3D9] bg-[#FAF8F5] p-4 dark:border-zinc-800 dark:bg-zinc-950/70">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600 ring-1 ring-indigo-200 dark:bg-indigo-600/20 dark:text-indigo-400 dark:ring-0">
                <Layers className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <h1 className="truncate text-base font-semibold text-[#171719] dark:text-zinc-100">
                  {invite.workspace_name}
                </h1>
                <p className="mt-0.5 text-xs text-[#57534E] dark:text-zinc-400">
                  Invited by{' '}
                  <span className="font-medium text-[#171719] dark:text-zinc-200">
                    {invite.inviter_name}
                  </span>
                </p>
              </div>
            </div>

            <div className="mt-4 flex items-center justify-between rounded-lg border border-[#E8E3D9] bg-[#F7F5F0] px-3.5 py-2.5 text-xs dark:border-zinc-800/80 dark:bg-zinc-950/40">
              <span className="text-[#57534E] dark:text-zinc-400">Assigned Role</span>
              <span className="inline-flex items-center gap-1 rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-indigo-700 dark:border-indigo-500/30 dark:bg-indigo-500/15 dark:text-indigo-300">
                <ShieldCheck className="h-3 w-3" />
                {invite.role}
              </span>
            </div>

            {error && (
              <div className="mt-4 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            {user ? (
              <div className="mt-6 space-y-3">
                <button
                  type="button"
                  onClick={handleJoinWorkspace}
                  disabled={accepting}
                  className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#171719] px-4 py-2.5 text-sm font-medium text-[#F7F5F0] transition hover:bg-[#27272A] disabled:cursor-not-allowed disabled:opacity-60 dark:bg-indigo-600 dark:text-white dark:hover:bg-indigo-500"
                >
                  {accepting ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <CheckCircle2 className="h-4 w-4" />
                  )}
                  {accepting ? 'Joining Workspace...' : 'Join Workspace'}
                </button>
                <p className="text-center text-[11px] text-[#6B665C] dark:text-zinc-500">
                  Signed in as{' '}
                  <span className="font-medium text-[#171719] dark:text-zinc-300">
                    {user.email}
                  </span>
                </p>
              </div>
            ) : (
              <div className="mt-6 space-y-2.5">
                <button
                  type="button"
                  onClick={() => handleAuthRedirect('/login')}
                  className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#171719] px-4 py-2.5 text-sm font-medium text-[#F7F5F0] transition hover:bg-[#27272A] dark:bg-indigo-600 dark:text-white dark:hover:bg-indigo-500"
                >
                  <LogIn className="h-4 w-4" />
                  Sign in to Join
                </button>
                <button
                  type="button"
                  onClick={() => handleAuthRedirect('/register')}
                  className="flex w-full items-center justify-center gap-2 rounded-lg border border-[#E8E3D9] bg-[#FAF8F5] px-4 py-2.5 text-sm font-medium text-[#27272A] transition hover:border-[#D8D1C5] hover:bg-[#EDE8DF] dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-200 dark:hover:border-zinc-700 dark:hover:bg-zinc-800"
                >
                  <UserPlus className="h-4 w-4" />
                  Create Account to Join
                </button>
              </div>
            )}
          </div>
        ) : null}
      </div>
    </div>
  )
}
