type BrandMarkProps = {
  size?: number
  className?: string
  monochrome?: boolean
}

export function BrandMark({ size = 28, className = 'brand-mark', monochrome = false }: BrandMarkProps) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      shapeRendering="crispEdges"
      aria-hidden="true"
    >
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M2 2H10V10H2V2ZM4 4V8H8V4H4ZM12 2H30V10H12V2ZM14 4V8H28V4H14ZM2 22H10V30H2V22ZM4 24V28H8V24H4ZM12 22H30V30H12V22ZM14 24V28H28V24H14Z"
        fill="currentColor"
      />
      <rect x="2" y="12" width="8" height="8" fill={monochrome ? 'currentColor' : 'var(--accent)'} />
      <rect x="12" y="12" width="18" height="8" fill={monochrome ? 'currentColor' : 'var(--accent)'} />
    </svg>
  )
}
