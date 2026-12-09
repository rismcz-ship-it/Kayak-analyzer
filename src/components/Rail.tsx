import type { ReactNode } from 'react'

export type TabKey = 'analyze' | 'compare'

/**
 * The id of the rail's gear button. `App.tsx` reads it to put focus back on
 * close, so the restore works on an engine that never focused the button in
 * the first place - which is why the id is declared HERE, beside the button,
 * rather than spelled as a string at the place that uses it.
 */
export const SETTINGS_GEAR_ID = 'settings-gear'

interface RailProps {
  tab: TabKey
  onTab: (tab: TabKey) => void
  /** Open the settings window. It is a dialog over the page, not a tab. */
  onOpenSettings: () => void
  settingsOpen: boolean
}

interface NavButtonProps {
  label: string
  active?: boolean
  /**
   * Set only on a control that toggles something ELSE open (the settings
   * gear, which opens a window over the page). Such a button is not a
   * destination, so it reports `aria-expanded` instead of `aria-current` -
   * announcing a toggle as the current page would tell a screen reader user
   * they navigated somewhere, when what happened is a window opened.
   */
  expanded?: boolean
  /** The element this control opens, when it opens one (the gear's dialog). */
  controls?: string
  /** Set only on the gear: a stable handle for the caller's focus restore. */
  id?: string
  disabled?: boolean
  title?: string
  onClick?: () => void
  children: ReactNode
}

function NavButton({
  label,
  active = false,
  expanded,
  controls,
  id,
  disabled = false,
  title,
  onClick,
  children,
}: NavButtonProps) {
  return (
    <button
      type="button"
      id={id}
      aria-current={expanded === undefined && active ? 'page' : undefined}
      aria-expanded={expanded}
      aria-haspopup={controls === undefined ? undefined : 'dialog'}
      aria-controls={controls}
      disabled={disabled}
      title={title}
      onClick={onClick}
      className={`flex h-[52px] w-13 flex-col items-center justify-center gap-1 rounded-lg transition-colors ${
        active ? 'bg-panel text-ink' : 'text-ink-3 hover:bg-panel hover:text-ink-2'
      } disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent`}
    >
      <span className={active ? 'text-accent-500' : undefined}>{children}</span>
      <span className="text-[11px]">{label}</span>
    </button>
  )
}

/**
 * The left rail: the app's only navigation. Two destinations — Analyze and
 * Compare do the work. The foot is no longer a third destination: it is the
 * entry that opens the settings WINDOW over whichever page is on screen, so
 * changing the water or the units no longer costs the user the hull they were
 * inspecting. That slot above the rule was reserved for a future destination
 * and it stays as free as it was.
 */
export default function Rail({ tab, onTab, onOpenSettings, settingsOpen }: RailProps) {
  return (
    <nav
      aria-label="Main"
      className="flex w-18 shrink-0 flex-col items-center border-r border-line bg-rail py-4"
    >
      {/* The app icon: the great-wave print, cropped square and shipped at
          96 px, drawn at 44 — so a hidpi screen gets the artwork itself
          rather than an upscaled 44. It carries its own navy frame, so it
          needs no border on the rail. */}
      <img src="/logo/wave-icon-96.png" alt="" className="mb-4 h-11 w-11" />

      {/* The two destinations as their own group, 8 px apart: each button's
          hover highlight is its own rounded rectangle, and with no gap the
          two rectangles touched, so hovering one entry read as lighting the
          other. */}
      <div className="flex flex-col gap-2">
        <NavButton
          label="Analyze"
          active={tab === 'analyze'}
          onClick={() => onTab('analyze')}
          title="Analyze hydrostatics"
        >
          <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className="h-5 w-5">
            <path
              d="M3 18h18M5 18c1.6-7 5.1-11 7-11s5.4 4 7 11"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </NavButton>

        <NavButton
          label="Compare"
          active={tab === 'compare'}
          onClick={() => onTab('compare')}
          title="Compare two runs"
        >
          <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className="h-5 w-5">
            <rect
              x="4"
              y="8"
              width="7"
              height="11"
              rx="1.2"
              stroke="currentColor"
              strokeWidth="1.5"
            />
            <rect
              x="13"
              y="5"
              width="7"
              height="11"
              rx="1.2"
              stroke="currentColor"
              strokeWidth="1.5"
            />
          </svg>
        </NavButton>
      </div>

      {/* The foot's rule rides 12 px above the entry it separates — close
          enough to read as belonging to the settings entry, after Richard
          judged the 16 px it first carried as leaving the rule floating too
          far up the rail — while the rail's own `py-4` keeps the 16 px floor
          under the button. */}
      <div className="mt-auto flex w-13 justify-center border-t border-line pt-3">
        {/* The preferences entry: the gear that OPENS the settings window. It
            is not a toggle, and cannot be: while the window is up its fixed
            backdrop covers the rail, so a second press on this button's slot is
            an outside click that closes the window - the click never reaches
            this handler. (Making it a toggle was rejected as order-fragile:
            React re-renders between that mousedown and the click, so a toggle's
            closure would read the post-close state and immediately re-open.)

            `active` still tracks the open state, which is what the keyboard
            and a screen reader are told through `aria-expanded`; on screen the
            dimmed page behind the window is what says the window is up. */}
        <NavButton
          label="Settings"
          active={settingsOpen}
          expanded={settingsOpen}
          controls="settings-dialog"
          id={SETTINGS_GEAR_ID}
          onClick={onOpenSettings}
          title="Settings — water, units, default conditions, models folder"
        >
          {/* The Settings entry's ORIGINAL icon, restored unchanged: three
              rules with three knobs, the mark the rail has always carried for
              preferences. The delivery that turned the tab into a window drew
              a gear in its place; Richard asked for the original back, and it
              is restored here verbatim - including the knobs' `--color-rail`
              fill, which matches the rail so the rule reads as passing behind
              each knob. */}
          <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className="h-5 w-5">
            <path
              d="M4 7h16M4 12h16M4 17h16"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
            />
            <circle
              cx="9"
              cy="7"
              r="2"
              fill="var(--color-rail)"
              stroke="currentColor"
              strokeWidth="1.5"
            />
            <circle
              cx="15"
              cy="12"
              r="2"
              fill="var(--color-rail)"
              stroke="currentColor"
              strokeWidth="1.5"
            />
            <circle
              cx="9"
              cy="17"
              r="2"
              fill="var(--color-rail)"
              stroke="currentColor"
              strokeWidth="1.5"
            />
          </svg>
        </NavButton>
      </div>
    </nav>
  )
}
