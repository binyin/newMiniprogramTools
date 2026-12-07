export const AUTH_LOADING_BLOCK_COUNT = 8
export const AUTH_LOADING_STEP_MS = 500

export function blocksAtStep(step: number): number[] {
  const safeStep = ((step % AUTH_LOADING_BLOCK_COUNT) + AUTH_LOADING_BLOCK_COUNT) % AUTH_LOADING_BLOCK_COUNT
  const out: number[] = new Array(AUTH_LOADING_BLOCK_COUNT).fill(0)
  for (let i = 0; i <= safeStep; i++) out[i] = 1
  return out
}

export function startAuthLoadingAnimation(
  setBlocks: (blocks: number[]) => void,
  stepMs: number = AUTH_LOADING_STEP_MS
): () => void {
  let step = 0
  setBlocks(blocksAtStep(step))
  const interval = setInterval(() => {
    step = (step + 1) % AUTH_LOADING_BLOCK_COUNT
    setBlocks(blocksAtStep(step))
  }, stepMs)
  return () => clearInterval(interval)
}
