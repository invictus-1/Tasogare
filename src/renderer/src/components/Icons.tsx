// Line icons, 16px on a 24px grid, 1.5px stroke, drawn in currentColor (see the design system's
// Iconography section). Placeholders until we adopt a full icon set.

type Props = { size?: number; className?: string; style?: React.CSSProperties }

function Icon({ size = 16, className, style, children, twilight }: Props & { children: React.ReactNode; twilight?: string }) {
  return (
    <svg className={`tw-icon ${className ?? ''}`} style={style} width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      {twilight ? (
        <>
          <g className="icon-standard">{children}</g>
          <path className="icon-twilight" d={twilight} />
        </>
      ) : children}
    </svg>
  )
}

export const StarIcon = (p: Props) => <Icon {...p}><path d="M12 3.5l2.6 5.3 5.8.8-4.2 4.1 1 5.8L12 16.8l-5.2 2.7 1-5.8-4.2-4.1 5.8-.8z" /></Icon>
export const PlusIcon = (p: Props) => <Icon {...p} twilight="M12 3.5v17M3.5 12h17"><path d="M12 5v14M5 12h14" /></Icon>
export const SendIcon = (p: Props) => <Icon {...p} twilight="M3.8 3.3 21.4 12 3.8 20.7 6 12ZM6 12h8"><path d="M12 19V5M5 12l7-7 7 7" /></Icon>
export const StopIcon = (p: Props) => <Icon {...p}><rect x="7" y="7" width="10" height="10" rx="1.5" /></Icon>
export const CopyIcon = (p: Props) => (
  <Icon {...p} twilight="M8.5 11.5a3 3 0 0 1 3-3h6.8a3 3 0 0 1 3 3v6.8a3 3 0 0 1-3 3h-6.8a3 3 0 0 1-3-3ZM15 5a3 3 0 0 0-3-2.3H6a3.3 3.3 0 0 0-3.3 3.3v6A3 3 0 0 0 5 15">
    <rect x="9" y="9" width="12" height="12" rx="2" />
    <path d="M5 15V5a2 2 0 0 1 2-2h8" />
  </Icon>
)
export const RefreshIcon = (p: Props) => (
  <Icon {...p} twilight="M20 9a8.5 8.5 0 1 0 0 6M20 3v6h-6"><path d="M3 12a9 9 0 0 1 15-6.7L21 8M21 3v5h-5M21 12a9 9 0 0 1-15 6.7L3 16M3 21v-5h5" /></Icon>
)
export const ChevronDown = (p: Props) => <Icon {...p}><path d="M6 9l6 6 6-6" /></Icon>
export const ChevronLeft = (p: Props) => <Icon {...p}><path d="M15 6l-6 6 6 6" /></Icon>
export const ChevronRight = (p: Props) => <Icon {...p}><path d="M9 6l6 6-6 6" /></Icon>
export const CheckIcon = (p: Props) => <Icon {...p}><path d="M5 12l5 5 9-10" /></Icon>
export const CloseIcon = (p: Props) => <Icon {...p}><path d="M6 6l12 12M18 6L6 18" /></Icon>
export const SettingsIcon = (p: Props) => (
  <Icon {...p} twilight="M2.8 7h3m6 0h9.4M2.8 17h9.4m6 0h3M11.8 7a3 3 0 1 1-6 0 3 3 0 1 1 6 0ZM18.2 17a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z">
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
  </Icon>
)
export const SlidersIcon = (p: Props) => (
  <Icon {...p}><path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0" /><circle cx="16" cy="6" r="2" /><circle cx="10" cy="12" r="2" /><circle cx="18" cy="18" r="2" /></Icon>
)
export const DocIcon = (p: Props) => (
  <Icon {...p}><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5M9 13h6M9 17h4" /></Icon>
)
export const PaperclipIcon =(p: Props) => (
  <Icon {...p} twilight="M20.4 10.1 11.1 19.4a5.3 5.3 0 0 1-7.5-7.5l8.8-8.8a3.7 3.7 0 0 1 5.2 5.2L9.3 16.6a2 2 0 0 1-2.8-2.8L14 6.3"><path d="M21 11l-8.5 8.5a5 5 0 0 1-7-7L14 4a3.5 3.5 0 0 1 5 5l-8.5 8.5a2 2 0 0 1-3-3L15 7" /></Icon>
)
export const PenIcon =(p: Props) => <Icon {...p}><path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16zM13.5 6.5l4 4" /></Icon>
export const UndoIcon =(p: Props) => <Icon {...p}><path d="M9 14L4 9l5-5M4 9h11a5 5 0 0 1 0 10h-3" /></Icon>
export const RedoIcon = (p: Props) => <Icon {...p}><path d="M15 14l5-5-5-5M20 9H9a5 5 0 0 0 0 10h3" /></Icon>
export const FolderIcon = (p: Props) => (
  <Icon {...p}><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></Icon>
)
export const FolderPlusIcon = (p: Props) => (
  <Icon {...p} twilight="M2 8.5V7a3 3 0 0 1 3-3h4l3 3h7a3 3 0 0 1 3 3v7a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3V8.5ZM12 10.5v6M9 13.5h6"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM12 11v5M9.5 13.5h5" /></Icon>
)
export const PinIcon = (p: Props) => (
  <Icon {...p}><path d="M9 4h6l-1 6 3 3v2H7v-2l3-3zM12 15v5" /></Icon>
)
export const SplitIcon = (p: Props) => (
  <Icon {...p} twilight="M2 7a2.5 2.5 0 0 1 2.5-2.5H10v15H4.5A2.5 2.5 0 0 1 2 17ZM14 4.5h5.5A2.5 2.5 0 0 1 22 7v10a2.5 2.5 0 0 1-2.5 2.5H14Z"><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M12 4v16" /></Icon>
)
export const SidebarIcon = (p: Props) => (
  <Icon {...p} twilight="M2.5 7.5a3 3 0 0 1 3-3h13a3 3 0 0 1 3 3v9a3 3 0 0 1-3 3h-13a3 3 0 0 1-3-3ZM9 4.5v15M5.5 8.5h.5M5.5 12h.5"><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M9 4v16" /></Icon>
)
export const PanelIcon = (p: Props) => <Icon {...p}><rect x="3.5" y="5" width="17" height="14" rx="2" /><path d="M14.5 5v14" /></Icon>
export const TrashIcon = (p: Props) => (
  <Icon {...p} twilight="M3 6h18M9 6V4a1.4 1.4 0 0 1 1.4-1.4h3.2A1.4 1.4 0 0 1 15 4v2M5 6l.9 13a2.5 2.5 0 0 0 2.5 2.3h7.2a2.5 2.5 0 0 0 2.5-2.3L19 6M10 10v7m4-7v7"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></Icon>
)
export const CloudIcon = (p: Props) => <Icon {...p}><path d="M7 18a5 5 0 0 1-.5-10A6 6 0 0 1 18 9a4.5 4.5 0 0 1-.5 9z" /></Icon>
export const ChipIcon = (p: Props) => (
  <Icon {...p}>
    <rect x="6" y="6" width="12" height="12" rx="2" />
    <path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4" />
  </Icon>
)
export const GridIcon = (p: Props) => (
  <Icon {...p}><rect x="4" y="4" width="7" height="7" rx="1.5" /><rect x="13" y="4" width="7" height="7" rx="1.5" /><rect x="4" y="13" width="7" height="7" rx="1.5" /><rect x="13" y="13" width="7" height="7" rx="1.5" /></Icon>
)
export const CalendarIcon = (p: Props) => (
  <Icon {...p}><rect x="4" y="5" width="16" height="15" rx="2" /><path d="M4 10h16M9 3v4M15 3v4" /></Icon>
)
export const BookIcon = (p: Props) => (
  <Icon {...p} twilight="M12 6.2C9.1 4.1 5.7 4 2 4.8V19q5.2-1.6 10 1.1 4.8-2.7 10-1.1V4.8c-3.7-.8-7.1-.7-10 1.4ZM12 6.2v13.9M17 4.5v6"><path d="M12 6c-2-1.5-5-2-8-1.5V19c3-.5 6 0 8 1.5 2-1.5 5-2 8-1.5V4.5C17 4 14 4.5 12 6zM12 6v14.5" /></Icon>
)
export const PeopleIcon = (p: Props) => (
  <Icon {...p}><circle cx="9" cy="8" r="3.5" /><path d="M3 20c.5-3.5 3-5.5 6-5.5s5.5 2 6 5.5M16 4.5a3.5 3.5 0 0 1 0 7M18 14.5c1.7.6 2.8 2.4 3 5.5" /></Icon>
)
export const SparkIcon = (p: Props) => (
  <Icon {...p} twilight="M4 20v-5M10.5 20v-9M17 20v-5M17 2c.6 3.7 1.5 4.6 5 5.2-3.5.7-4.4 1.6-5 5.2-.7-3.6-1.6-4.5-5-5.2 3.4-.6 4.3-1.5 5-5.2Z"><path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z" /></Icon>
)
export const TargetIcon = (p: Props) => (
  <Icon {...p}><circle cx="12" cy="12" r="8.5" /><circle cx="12" cy="12" r="4.5" /><circle cx="12" cy="12" r="1" /></Icon>
)
export const BulbIcon = (p: Props) => (
  <Icon {...p}><path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2V16h5v-.1c0-.8.4-1.5 1-2A6 6 0 0 0 12 3z" /></Icon>
)
export const TrophyIcon = (p: Props) => (
  <Icon {...p}><path d="M8 4h8v5a4 4 0 0 1-8 0zM8 6H4.5a3 3 0 0 0 3.5 4M16 6h3.5a3 3 0 0 1-3.5 4M12 13v4M8 21h8M9 21c0-2 1-4 3-4s3 2 3 4" /></Icon>
)
export const ExportIcon = (p: Props) => (
  <Icon {...p}><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5M12 11v6M9 14l3 3 3-3" /></Icon>
)
export const BoltIcon = (p: Props) => <Icon {...p}><path d="M13 3L5 14h6l-1 7 8-11h-6z" /></Icon>
export const FlameIcon = (p: Props) => (
  <Icon {...p}><path d="M12 21c-3.9 0-6.5-2.7-6.5-6.3 0-3.6 3-5.8 3.8-9.7 2.3 1.3 3.3 3.4 3.4 5.3 1-.9 1.6-2.2 1.7-3.6 2.4 1.9 4.1 4.8 4.1 8 0 3.6-2.6 6.3-6.5 6.3z" /></Icon>
)
export const TrendIcon = (p: Props) => <Icon {...p}><path d="M3 17l6-6 4 4 8-8M15 7h6v6" /></Icon>
export const FeatherIcon = (p: Props) => (
  <Icon {...p} twilight="M3 21 15.5 8.5M6 18C5.4 9.4 11 3.1 21.5 2.5l-1 5.1-3.4 1.7 2.4.1c-2.1 5.7-6.4 8.9-13.5 8.6Z"><path d="M20 4c-6 0-11 3.5-12.5 10L6 20M7.5 14H15M10 10h8c1.5-2 2-4 2-6" /></Icon>
)
export const MoonIcon = (p: Props) => <Icon {...p}><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" /></Icon>
export const SunIcon = (p: Props) => (
  <Icon {...p}><circle cx="12" cy="12" r="4" /><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4" /></Icon>
)
export const SpeechIcon = (p: Props) => <Icon {...p} twilight="M8 19 4 22V17C2.6 15.6 2 13.9 2 11.3 2 5.6 6 3 12 3s10 2.8 10 8.3c0 5.1-3.8 8.1-10 8.1L8 19ZM7.5 9.4h9M7.5 13.5h5.6"><path d="M4 5h16v11H9l-5 4z" /></Icon>
export const ScaleIcon = (p: Props) => (
  <Icon {...p} twilight="M12 3v17M7.5 21h9M3.5 7Q8 7 12 5q4 2 8.5 2M5.5 7l-4 8h8l-4-8ZM1.5 15a4.5 4.5 0 0 0 8 0M18.5 7l-4 8h8l-4-8ZM14.5 15a4.5 4.5 0 0 0 8 0"><path d="M12 4v16M7 20h10M5 8h14M5 8l-3 6a3 3 0 0 0 6 0zM19 8l-3 6a3 3 0 0 0 6 0z" /></Icon>
)
export const LockIcon = (p: Props) => <Icon {...p}><rect x="5" y="10" width="14" height="10" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3" /></Icon>
export const ToolIcon = (p: Props) => (
  <Icon {...p}><path d="M14.5 6.5a4 4 0 0 0 5 5l-8.5 8.5a2.1 2.1 0 0 1-3-3zM14.5 6.5L17 4l3 3-2.5 2.5" /></Icon>
)
export const HistoryIcon = (p: Props) => <Icon {...p}><path d="M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 7v5l3 2" /></Icon>
export const MicIcon = (p: Props) => (
  <Icon {...p} twilight="M15.6 6v5.5a3.6 3.6 0 0 1-7.2 0V6a3.6 3.6 0 1 1 7.2 0ZM5 11a7 7 0 0 0 14 0M12 18v3.5"><rect x="9" y="3.5" width="6" height="11" rx="3" /><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v2.5" /></Icon>
)
export const SpeakerIcon = (p: Props) => (
  <Icon {...p} twilight="M3 9h4l5-4v14l-5-4H3ZM16 8.5a5 5 0 0 1 0 7M18.8 5.5a9 9 0 0 1 0 13"><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" /><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11" /></Icon>
)
export const PulseIcon = (p: Props) => <Icon {...p}><path d="M3 12h4l2-6 4 12 2-6h6" /></Icon>
export const SearchIcon = (p: Props) => <Icon {...p} twilight="M18.3 10.6a7.7 7.7 0 1 1-15.4 0 7.7 7.7 0 1 1 15.4 0ZM16.1 16.1 21.5 21.5"><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4.5 4.5" /></Icon>
export const AlertIcon = (p: Props) => <Icon {...p}><circle cx="12" cy="12" r="9" /><path d="M12 8v5M12 16.5v.5" /></Icon>
export const InfoIcon = (p: Props) => <Icon {...p}><circle cx="12" cy="12" r="9" /><path d="M12 11v5.5M12 7.5v.5" /></Icon>
export const BranchIcon = (p: Props) => (
  <Icon {...p}><circle cx="6" cy="5" r="2" /><circle cx="6" cy="19" r="2" /><circle cx="18" cy="8" r="2" /><path d="M6 7v10M18 10c0 4-6 3-11.5 7.5" /></Icon>
)
export const GlobeIcon = (p: Props) => <Icon {...p}><circle cx="12" cy="12" r="8.5" /><path d="M3.5 12h17M12 3.5c2.5 2.6 3.7 5.4 3.7 8.5s-1.2 5.9-3.7 8.5c-2.5-2.6-3.7-5.4-3.7-8.5s1.2-5.9 3.7-8.5z" /></Icon>
export const CodeIcon = (p: Props) => <Icon {...p}><path d="M8.5 7L3.5 12l5 5M15.5 7l5 5-5 5M13.5 4.5l-3 15" /></Icon>
export const ImageIcon = (p: Props) => (
  <Icon {...p}><rect x="3.5" y="4.5" width="17" height="15" rx="2" /><circle cx="9" cy="10" r="1.6" /><path d="M20.5 16l-5-5-9 8.5" /></Icon>
)
