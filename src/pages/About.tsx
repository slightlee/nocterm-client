import './About.css';

function About() {
  return (
    <div className="page about">
      <h1>关于</h1>
      <div className="info-card">
        <h2>Nocterm Client</h2>
        <p>版本: 0.1.0</p>
        <p>技术栈: Tauri 2 + React 18 + TypeScript</p>
      </div>
    </div>
  );
}

export default About;
