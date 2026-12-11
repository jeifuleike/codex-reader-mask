import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import {
  type UpdateCheckOptions,
  type UpdateCheckResult,
  checkForUpdates
} from '../../core/update-checker';

export type UpdateCheckerOptions = Pick<
  UpdateCheckOptions,
  'fetchImpl' | 'storage' | 'localVersion' | 'timeoutMs'
>;

export interface UpdateCheckerController {
  result: UpdateCheckResult | null;
  checking: boolean;
  checkNow: () => Promise<void>;
}

export function useUpdateChecker(options: UpdateCheckerOptions = {}): UpdateCheckerController {
  const [result, setResult] = useState<UpdateCheckResult | null>(null);
  const [checking, setChecking] = useState(false);
  const mounted = useRef(true);
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const run = useCallback(async (force: boolean) => {
    setChecking(true);
    try {
      const next = await checkForUpdates({ ...optionsRef.current, force });
      if (mounted.current) setResult(next);
    } catch {
      // checkForUpdates already degrades internally; never break the popup flow.
    } finally {
      if (mounted.current) setChecking(false);
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    void run(false);
    return () => {
      mounted.current = false;
    };
  }, [run]);

  const checkNow = useCallback(() => run(true), [run]);

  return { result, checking, checkNow };
}
