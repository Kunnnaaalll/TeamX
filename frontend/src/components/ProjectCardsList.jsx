import { ExternalLink, FolderGit2 } from 'lucide-react'
import { isSafeHttpUrl } from '../lib/profileMedia'

const PROJECT_STATUS_META = {
  active: {
    label: 'Active',
    badgeClass:
      'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300',
  },
  completed: {
    label: 'Completed',
    badgeClass:
      'border-indigo-200 bg-indigo-50 text-indigo-700 dark:border-indigo-500/30 dark:bg-indigo-500/10 dark:text-indigo-300',
  },
  paused: {
    label: 'Paused',
    badgeClass:
      'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300',
  },
}

export default function ProjectCardsList({
  projects = [],
  emptyMessage = 'No projects added yet.',
  compact = false,
}) {
  const list = Array.isArray(projects) ? projects : []

  if (list.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[#DFD8CA] px-4 py-6 text-center dark:border-white/[0.08]">
        <FolderGit2 className="h-5 w-5 text-[#857F74] dark:text-zinc-500" />
        <p className="mt-2 text-xs text-[#6B665C] dark:text-zinc-500">{emptyMessage}</p>
      </div>
    )
  }

  return (
    <div className={compact ? 'space-y-2.5' : 'grid grid-cols-1 gap-3 md:grid-cols-2'}>
      {list.map((project, idx) => {
        const statusMeta =
          PROJECT_STATUS_META[(project?.status || 'active').toLowerCase()] ||
          PROJECT_STATUS_META.active
        const safeLink = isSafeHttpUrl(project?.link) ? project.link.trim() : null
        const techStack = Array.isArray(project?.tech_stack) ? project.tech_stack : []

        return (
          <article
            key={project?.id || `${project?.title}-${idx}`}
            className="flex flex-col justify-between rounded-xl border border-[#E8E3D9] bg-[#FAF8F5] p-4 transition hover:border-[#D5CEC0] dark:border-white/[0.08] dark:bg-zinc-950/65 dark:hover:border-white/[0.14]"
          >
            <div>
              <div className="flex items-start justify-between gap-2.5">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <h4 className="truncate text-sm font-semibold text-[#171719] dark:text-zinc-100">
                      {project?.title || 'Untitled Project'}
                    </h4>
                    <span
                      className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${statusMeta.badgeClass}`}
                    >
                      {statusMeta.label}
                    </span>
                  </div>
                  {project?.role && (
                    <div className="mt-1">
                      <span className="inline-flex items-center rounded-md border border-[#E8E3D9] bg-[#FFFFFF] px-2 py-0.5 text-[11px] font-medium text-[#27272A] dark:border-white/[0.08] dark:bg-zinc-900 dark:text-zinc-300">
                        {project.role}
                      </span>
                    </div>
                  )}
                </div>

                {safeLink && (
                  <a
                    href={safeLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    title="Open project link"
                    aria-label={`Open ${project?.title || 'project'} link`}
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[#E8E3D9] bg-[#FFFFFF] px-2 py-1 text-[11px] font-medium text-indigo-600 transition hover:border-indigo-300 hover:text-indigo-700 dark:border-white/[0.08] dark:bg-zinc-900 dark:text-indigo-300 dark:hover:border-indigo-500/40 dark:hover:text-indigo-200"
                  >
                    <span>View</span>
                    <ExternalLink className="h-3 w-3" />
                  </a>
                )}
              </div>

              {project?.description && (
                <p className="mt-2 whitespace-pre-wrap text-xs leading-relaxed text-[#6B665C] dark:text-zinc-400">
                  {project.description}
                </p>
              )}
            </div>

            {techStack.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-1.5 border-t border-[#ECE7DD] pt-2.5 dark:border-white/[0.06]">
                {techStack.map((tag) => (
                  <span
                    key={tag}
                    className="rounded-full border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] text-indigo-700 dark:border-indigo-500/20 dark:bg-indigo-500/10 dark:text-indigo-200"
                  >
                    {tag}
                  </span>
                ))}
              </div>
            )}
          </article>
        )
      })}
    </div>
  )
}
