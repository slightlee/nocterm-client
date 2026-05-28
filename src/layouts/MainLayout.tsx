import { Outlet, Link, useLocation } from 'react-router-dom';
import './MainLayout.css';

function MainLayout() {
  const location = useLocation();

  return (
    <div className="layout">
      <nav className="sidebar">
        <div className="logo">Nocterm</div>
        <ul className="nav-links">
          <li>
            <Link to="/" className={location.pathname === '/' ? 'active' : ''}>
              首页
            </Link>
          </li>
          <li>
            <Link to="/about" className={location.pathname === '/about' ? 'active' : ''}>
              关于
            </Link>
          </li>
          <li>
            <Link to="/settings" className={location.pathname === '/settings' ? 'active' : ''}>
              设置
            </Link>
          </li>
        </ul>
      </nav>
      <main className="content">
        <Outlet />
      </main>
    </div>
  );
}

export default MainLayout;
