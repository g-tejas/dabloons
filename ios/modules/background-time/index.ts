import { requireOptionalNativeModule } from 'expo';

const native = requireOptionalNativeModule<{ begin(name: string): number; end(task: number): void }>('BackgroundTime');

/** Run `work` with iOS background time, so a suspension does not cut it off (without the native module, as is). */
export async function withBackgroundTime<T>(name: string, work: () => Promise<T>): Promise<T> {
  const task = native?.begin(name);
  try {
    return await work();
  } finally {
    if (task !== undefined) native?.end(task);
  }
}
