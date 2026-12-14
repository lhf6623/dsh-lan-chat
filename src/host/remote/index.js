// 平台 provider 选择。目前只有 macOS 被控端；其他系统明确返回 unsupported，不做假装可用。
import { MacRemoteProvider } from './macos.js'

export function createPlatformRemoteProvider(platform = process.platform) {
  if (platform === 'darwin') return new MacRemoteProvider()
  return {
    platform: platform === 'win32' ? 'windows' : platform === 'linux' ? 'linux' : platform,
    supported: false,
    label: '',
    async probe() { return { screen: null, accessibility: null } },
    async capture() { throw new Error('remote control is not supported on this platform') },
    async createInjector() { throw new Error('remote control is not supported on this platform') },
  }
}