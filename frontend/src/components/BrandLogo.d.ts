import type { CSSProperties, JSX, MouseEventHandler } from 'react'

export interface BrandLogoProps {
  to?: string
  onClick?: MouseEventHandler<HTMLAnchorElement>
  sizeClass?: string
  heightClass?: string
  subtitle?: string
  className?: string
  style?: CSSProperties
}

export default function BrandLogo(props: BrandLogoProps): JSX.Element
