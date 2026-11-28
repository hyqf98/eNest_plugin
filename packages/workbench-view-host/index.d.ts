export interface ViewGrant { type: 'view' | 'settings'; root: string; entry: string; digest: string; files: Readonly<Record<string, string>>; actions?: readonly string[]; title?: string; release(): void | Promise<void> }
export interface WorkbenchViewOptions {
  runtime: { view(id: string, viewId: string): Promise<ViewGrant | null> }
  host(method: string, params: Record<string, unknown>): Promise<unknown>
  pageOrigin?: string | null
  assertCurrent(): void
  onClose?(token: string): void | Promise<void>
}
export function createWorkbenchViewHost(options: WorkbenchViewOptions): {
  open(input: { id?: unknown; viewId?: unknown; type?: unknown }): Promise<{token: string; url: string; title: string; actions: string[]}>
  close(input: {token?: unknown}): Promise<void>
  authorize(token: unknown, operation: unknown): { id: string; viewId: string }
  dispose(): Promise<void>
}
