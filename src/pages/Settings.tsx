import { useState, useEffect } from 'react';
import { getAppInfo, getSystemInfo, greet, type AppInfo, type SystemInfo } from '../lib/commands';
import { useTheme } from '../hooks';
import type { Theme } from '../stores';
import './Settings.css';

function Settings() {
  const { theme, setTheme } = useTheme();
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null);
  const [systemInfo, setSystemInfo] = useState<SystemInfo | null>(null);
  const [greeting, setGreeting] = useState('');
  const [name, setName] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    loadInfo();
  }, []);

  async function loadInfo() {
    setLoading(true);
    try {
      const [app, system] = await Promise.all([getAppInfo(), getSystemInfo()]);
      setAppInfo(app);
      setSystemInfo(system);
    } catch (error) {
      console.error('Failed to load info:', error);
    } finally {
      setLoading(false);
    }
  }

  async function handleGreet() {
    if (!name.trim()) return;
    try {
      const result = await greet(name);
      setGreeting(result);
    } catch (error) {
      console.error('Greet failed:', error);
    }
  }

  if (loading) {
    return <div className="page settings">加载中...</div>;
  }

  return (
    <div className="page settings">
      <h1>设置</h1>

      <section className="info-section">
        <h2>主题</h2>
        <div className="theme-options">
          {(['light', 'dark', 'system'] as Theme[]).map((t) => (
            <button
              key={t}
              className={`theme-button ${theme === t ? 'active' : ''}`}
              onClick={() => setTheme(t)}
            >
              {t === 'light' ? '浅色' : t === 'dark' ? '深色' : '跟随系统'}
            </button>
          ))}
        </div>
      </section>

      <section className="info-section">
        <h2>应用信息</h2>
        {appInfo && (
          <div className="info-grid">
            <div className="info-item">
              <span className="label">名称</span>
              <span className="value">{appInfo.name}</span>
            </div>
            <div className="info-item">
              <span className="label">版本</span>
              <span className="value">{appInfo.version}</span>
            </div>
            <div className="info-item">
              <span className="label">系统</span>
              <span className="value">{appInfo.os}</span>
            </div>
            <div className="info-item">
              <span className="label">架构</span>
              <span className="value">{appInfo.arch}</span>
            </div>
          </div>
        )}
      </section>

      <section className="info-section">
        <h2>系统信息</h2>
        {systemInfo && (
          <div className="info-grid">
            <div className="info-item">
              <span className="label">主机名</span>
              <span className="value">{systemInfo.hostname}</span>
            </div>
            <div className="info-item">
              <span className="label">用户名</span>
              <span className="value">{systemInfo.username}</span>
            </div>
            <div className="info-item">
              <span className="label">主目录</span>
              <span className="value">{systemInfo.home_dir}</span>
            </div>
          </div>
        )}
      </section>

      <section className="info-section">
        <h2>IPC 测试</h2>
        <div className="greet-form">
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="输入名字"
            className="greet-input"
          />
          <button onClick={handleGreet} className="greet-button">
            打招呼
          </button>
        </div>
        {greeting && <p className="greeting-result">{greeting}</p>}
      </section>
    </div>
  );
}

export default Settings;
