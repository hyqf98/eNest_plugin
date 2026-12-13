import { pkIconPaths } from '@enest/plugin-kit/icons'

const directions = { left: 'chevronLeft', right: 'chevronRight' }

export function Icon({ name, size, className = '', ...props }) {
  const path = pkIconPaths[directions[name] ?? name]
  if (typeof path !== 'string') return null
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      className={`sa-icon${className ? ` ${className}` : ''}`}
      aria-hidden="true"
      {...props}
      dangerouslySetInnerHTML={{ __html: path }}
    />
  )
}
