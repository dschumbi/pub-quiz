import { createRoot } from 'react-dom/client';
import './styles.css';
import Player from './Player.jsx';
import Beamer from './Beamer.jsx';
import Host from './Host.jsx';
import Preview from './Preview.jsx';
import { ConfirmLogin, AcceptInvite } from './Account.jsx';
import Admin from './Admin.jsx';
import { Impressum, Datenschutz } from './Legal.jsx';

const path = location.pathname.replace(/\/+$/, '');
const ROUTES = { '/beamer': Beamer, '/host': Host, '/vorschau': Preview, '/login/bestaetigen': ConfirmLogin, '/einladung': AcceptInvite, '/admin': Admin, '/impressum': Impressum, '/datenschutz': Datenschutz };
const View = ROUTES[path] || Player;
createRoot(document.getElementById('root')).render(<View />);
