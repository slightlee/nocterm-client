const silentOutputCounts = new Map<string, number>();

function keyOf(connectionId: string, terminalId?: string | null): string {
  return `${connectionId}:${terminalId ?? ''}`;
}

export function beginSilentTerminalOutput(
  connectionId: string,
  terminalId?: string | null
): () => void {
  const key = keyOf(connectionId, terminalId);
  silentOutputCounts.set(key, (silentOutputCounts.get(key) ?? 0) + 1);
  return () => {
    const current = silentOutputCounts.get(key) ?? 0;
    if (current <= 1) {
      silentOutputCounts.delete(key);
      return;
    }
    silentOutputCounts.set(key, current - 1);
  };
}

export function isTerminalOutputSilent(connectionId: string, terminalId?: string | null): boolean {
  return (silentOutputCounts.get(keyOf(connectionId, terminalId)) ?? 0) > 0;
}
