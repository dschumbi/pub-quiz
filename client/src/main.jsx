import { createRoot } from 'react-dom/client';
import './styles.css';
import Player from './Player.jsx';
import Beamer from './Beamer.jsx';
import Host from './Host.jsx';
import Preview from './Preview.jsx';

const path = location.pathname.replace(/\/+$/, '');
const View = path === '/beamer' ? Beamer : path === '/host' ? Host : path === '/vorschau' ? Preview : Player;
createRoot(document.getElementById('root')).render(<View />);
