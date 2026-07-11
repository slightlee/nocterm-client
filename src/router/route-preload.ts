export function loadMonitorView() {
  return import('../views/MonitorView');
}

export function preloadMonitorView() {
  void loadMonitorView();
}
