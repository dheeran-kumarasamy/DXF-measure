import React from 'react'
import { Link } from 'react-router-dom'

export default function BrandLogo({
  to = '/',
  onClick,
  heightClass = 'h-8',
  subtitle = '',
  className = '',
  style,
  imgStyle,
}) {
  return (
    <Link
      to={to}
      onClick={onClick}
      aria-label="PlanOhub.in — Return to Home Screen"
      title="Return to PlanOhub.in Home"
      className={`inline-flex items-center gap-3 rounded-md transition-opacity hover:opacity-85 focus:outline-none focus:ring-2 focus:ring-blueprint/30 ${className}`}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 10,
        textDecoration: 'none',
        ...style,
      }}
    >
      <img
        src="/planohub-logo.png"
        alt="PlanOhub.in"
        className={`${heightClass} w-auto object-contain select-none`}
        style={{
          display: 'block',
          width: 'auto',
          objectFit: 'contain',
          ...imgStyle,
        }}
      />
      {subtitle ? (
        <span className="hidden border-l border-border pl-3 text-xs font-medium text-ink/55 sm:inline">
          {subtitle}
        </span>
      ) : null}
    </Link>
  )
}
