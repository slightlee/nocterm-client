import { useTerminalBridge } from '../components/terminal/useTerminalBridge';
import TerminalTabs from '../components/terminal/TerminalTabs';

function ConnectionsView() {
  useTerminalBridge();

  return <TerminalTabs />;
}

export default ConnectionsView;
