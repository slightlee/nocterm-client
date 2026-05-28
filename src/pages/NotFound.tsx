import { Link } from 'react-router-dom';
import './NotFound.css';

function NotFound() {
  return (
    <div className="page not-found">
      <h1>404</h1>
      <p>页面不存在</p>
      <Link to="/" className="back-home">
        返回首页
      </Link>
    </div>
  );
}

export default NotFound;
