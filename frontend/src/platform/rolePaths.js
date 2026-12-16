export function getRoleHomePath(role) {
  switch (String(role || '').toLowerCase()) {
    case 'architect':
      return '/architect'
    case 'builder':
      return '/builder'
    case 'dealer':
      return '/prices'
    case 'admin':
      return '/admin'
    case 'client':
      return '/client'
    default:
      return '/login'
  }
}
