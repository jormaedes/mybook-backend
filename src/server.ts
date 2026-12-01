import express, { ErrorRequestHandler } from 'express';
import cors from 'cors';
import { passport } from './config/passport.js';
import session from 'express-session';
import authRouter from './routes/auth.js';
import postsRouter from './routes/posts.js';
import usersRouter from './routes/users.js';

const isProd = process.env.NODE_ENV === "production";

const app = express();

app.set('trust proxy', 1);

app.use(cors({
  origin: process.env.CLIENT_URL,
  credentials: true
}));

app.use(express.json());
app.use(session({
  secret: process.env.SESSION_SECRET || 'mybook-default-session-secret',
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    secure: isProd,
    sameSite: isProd ? "none" : "lax",
    maxAge: 1000 * 60 * 60 * 24 * 7,
  }
}));

app.use(passport.initialize());
app.use(passport.session());


app.get('/api/health', (req, res) => {
  res.json({ message: 'ok' });
});

app.use('/api/auth', authRouter);
app.use('/api/posts', postsRouter);
app.use('/api/users', usersRouter);

app.use((_req, res) => {
  res.status(404).json({ error: 'Rota não encontrada' });
});

const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err.status === 401) {
    return res.status(401).json({
      message: 'Email ou password incorretos'
    });
  }

  if (typeof err.status === "number" && err.status >= 400 && err.status < 500) {
    return res.status(err.status).json({
      error: err.message || "Pedido inválido."
    });
  }

  console.error(err);
  res.status(500).json({ error: "Erro interno do servidor." });
};

app.use(errorHandler);

const PORT = process.env.PORT || 4000;
app.listen(PORT, () => {
  console.log(`API rodando na porta: ${PORT}`);
});