const SERVICE_LABELS = {
  'frontend-proxy': 'Edge Proxy',
  frontend: 'Web Storefront',
  'image-provider': 'Image Server',
  'product-catalog': 'Product Catalog',
  recommendation: 'Recommendations',
  ad: 'Ads Service',
  cart: 'Shopping Cart',
  'valkey-cart': 'Cart Cache (Valkey)',
  checkout: 'Checkout',
  payment: 'Payment Service',
  currency: 'Currency Converter',
  shipping: 'Shipping Calculator',
  quote: 'Shipping Quotes',
  email: 'Order Emails',
  flagd: 'Feature Flags',
  'load-generator': 'Traffic Simulator',
}

export function friendlyServiceName(raw) {
  if (!raw) return 'Unknown'
  return SERVICE_LABELS[raw] || raw.replace(/-/g, ' ').replace(/\b\w/g, c => c.toUpperCase())
}

const RECOVERY_STATUS_LABELS = {
  PendingApproval: 'Needs Approval',
  Queued: 'Queued',
  Claimed: 'Starting',
  Running: 'Restarting',
  Verifying: 'Verifying Health',
  Succeeded: 'Recovered',
  Failed: 'Failed',
  Escalated: 'Escalated',
}

export function friendlyRecoveryStatus(status) {
  return RECOVERY_STATUS_LABELS[status] || status
}

const ROLE_LABELS = {
  admin: 'Platform Admin',
  devops: 'DevOps / SRE',
  developer: 'Developer',
  qa: 'QA Tester',
  viewer: 'Viewer',
}

export function friendlyRoleName(role) {
  return ROLE_LABELS[role] || role || 'Viewer'
}
