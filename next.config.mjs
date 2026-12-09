/** @type {import('next').NextConfig} */
const nextConfig = {
  experimental: {
    agentUpgrade: 'security',
    cpus: 1,
  },
  images: {
    unoptimized: true,
  },
  async headers() {
    return [{
      source: '/sw.js',
      headers: [{ key: 'Cache-Control', value: 'no-cache' }],
    }]
  },
}

export default nextConfig
