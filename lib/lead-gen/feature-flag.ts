export function isLeadDiscoveryEnabled(): boolean {
  return process.env.NEXT_PUBLIC_ENABLE_LEAD_WATERFALL === 'true';
}
