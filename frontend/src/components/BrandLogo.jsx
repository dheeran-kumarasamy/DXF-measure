import React from 'react'
import { Link } from 'react-router-dom'

export default function BrandLogo({
  to = '/',
  onClick,
  sizeClass = 'text-2xl',
  heightClass = '',
  subtitle = '',
  className = '',
  style,
}) {
  const computedSize = sizeClass || (heightClass === 'h-7' ? 'text-xl' : 'text-2xl')

  return (
    <Link
      to={to}
      onClick={onClick}
      aria-label="PlanOHub.in — Return to Home Screen"
      title="Return to PlanOHub.in Home"
      className={`inline-flex items-center gap-3 rounded-lg transition-opacity hover:opacity-85 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#f97316]/40 ${className}`}
      style={{ textDecoration: 'none', ...style }}
    >
      <span
        className={`brand-wordmark inline-flex items-baseline leading-none select-none text-[#1e293b] ${computedSize}`}
      >
        <span>Plan</span>
        <span className="text-[#A8AE8A]">O</span>
        <span>Hub</span>
        <span className="ml-0.5 text-[0.5em] font-semibold text-[#A8AE8A]">.in</span>
      </span>
      {subtitle ? (
        <span className="hidden border-l border-[#1e293b]/10 pl-3 text-xs font-medium text-[#64748b] sm:inline">
          {subtitle}
        </span>
      ) : null}
    </Link>
  )
}
