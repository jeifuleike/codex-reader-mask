import { type AdapterRegistry, defaultRegistry } from '../core/adapter-registry';
import { twitterAdapter } from './twitter';
import { wereadAdapter } from './weread';
import { wereadSearchAdapter } from './weread-search';

export const BUILTIN_ADAPTERS = [wereadAdapter, wereadSearchAdapter, twitterAdapter] as const;

export function registerBuiltinAdapters(
  registry: AdapterRegistry = defaultRegistry
): AdapterRegistry {
  for (const adapter of BUILTIN_ADAPTERS) {
    registry.registerAdapter(adapter);
  }
  return registry;
}

export { twitterAdapter, wereadAdapter, wereadSearchAdapter };
