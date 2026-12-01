# MyBook Backend

API REST de uma rede social construída com Node.js, Express, Prisma, PostgreSQL, Passport e Cloudinary.

Frontend: [mybook-frontend](https://github.com/jormaedes/mybook-frontend)

## Tecnologias

- Node.js + TypeScript
- Express 5
- Prisma 7 + PostgreSQL
- Passport.js com autenticação local e GitHub
- Express Session
- Multer + Cloudinary
- Express Validator

## Instalação

```bash
npm install
npx prisma generate
npx prisma migrate deploy
npm run dev
```

A API utiliza, por padrão, a porta `4000`.

## Variáveis de ambiente

```env
DATABASE_URL=
CLIENT_URL=http://localhost:3000
SESSION_SECRET=
NODE_ENV=development
PASSWORD_HASH_NUMBER=10
GITHUB_CLIENT_ID=
GITHUB_CLIENT_SECRET=
GITHUB_CALLBACK_URL=http://localhost:4000/api/auth/github/callback
CLOUDINARY_CLOUD_NAME=
CLOUDINARY_API_KEY=
CLOUDINARY_API_SECRET=
```

Nunca coloque credenciais reais em ficheiros versionados. Em produção, use variáveis secretas da plataforma de deploy.

## Autenticação

A API usa sessão com cookie HTTP-only. Todas as rotas protegidas exigem o utilizador autenticado.

Para chamadas entre frontend e backend com domínios diferentes, configure `CLIENT_URL`, `credentials: true` no CORS e `withCredentials: true` no cliente HTTP.

## Modelo de utilizador retornado

A password não é incluída:

```json
{
  "id": 1,
  "username": "guest",
  "email": "guest@odinbook.dev",
  "avatarUrl": "https://...",
  "avatarPublicId": null,
  "coverUrl": null,
  "coverPublicId": null,
  "githubId": null,
  "isGuest": false,
  "bio": null,
  "createdAt": "2026-11-27T12:00:00.000Z"
}
```

## Rotas gerais

### Verificar saúde da API

```http
GET /api/health
```

Retorno `200 OK`:

```json
{
  "message": "ok"
}
```

## Autenticação

### Criar conta

```http
POST /api/auth/register
Content-Type: application/json
```

Corpo:

```json
{
  "username": "joao",
  "email": "joao@example.com",
  "password": "password123"
}
```

Retorno `201 Created`:

```json
{
  "user": {}
}
```

Username ou email repetidos retornam `409`:

```json
{
  "error": "Username ou email já estão em uso."
}
```

### Login

```http
POST /api/auth/login
Content-Type: application/json
```

Corpo:

```json
{
  "email": "joao@example.com",
  "password": "password123"
}
```

Retorno `200 OK`:

```json
{
  "user": {}
}
```

### Login como convidado

```http
POST /api/auth/guest
```

Retorno `200 OK`:

```json
{
  "user": {}
}
```

### Utilizador autenticado

```http
GET /api/auth/me
```

Retorno `200 OK`:

```json
{
  "user": {}
}
```

### Logout

```http
POST /api/auth/logout
```

Retorno `204 No Content`.

### Login pelo GitHub

```http
GET /api/auth/github
```

Inicia o fluxo OAuth. O callback é:

```http
GET /api/auth/github/callback
```

Em caso de falha, redireciona para `CLIENT_URL/login?error=github`. Em caso de sucesso, redireciona para `CLIENT_URL`.

## Utilizadores

Todas as rotas desta secção exigem autenticação.

### Pesquisar por username

```http
GET /api/users/search?username=jo
```

Pesquisa usernames parcialmente, sem diferenciar maiúsculas de minúsculas, e retorna até 20 resultados ordenados alfabeticamente.

Retorno `200 OK`:

```json
{
  "users": [
    {
      "id": 1,
      "username": "joao",
      "avatarUrl": "https://...",
      "bio": null,
      "followStatus": "PENDING"
    }
  ]
}
```

O parâmetro `username` é obrigatório; se estiver vazio ou ausente, retorna `400 Bad Request`.

### Ver perfil

```http
GET /api/users/:id
```

Retorna os dados públicos do utilizador e as contagens de posts, seguidores e pessoas seguidas.

Retorno `200 OK`:

```json
{
  "user": {
    "id": 1,
    "username": "joao",
    "avatarUrl": "https://...",
    "coverUrl": "https://...",
    "bio": null,
    "createdAt": "2026-11-27T12:00:00.000Z",
    "followStatus": "ACCEPTED",
    "_count": {
      "posts": 3,
      "followers": 12,
      "following": 8
    }
  }
}
```

Retorna `400 Bad Request` para um ID inválido e `404 Not Found` se o utilizador não existir.

### Atualizar o próprio perfil

```http
PATCH /api/users/me
Content-Type: multipart/form-data
```

Campos opcionais:

- `username`: novo username, não pode estar vazio nem ser `guest`.
- `email`: novo endereço de email válido.
- `password`: nova palavra-passe; será armazenada com hash.
- `avatar`: ficheiro da foto de perfil.
- `cover`: ficheiro da foto de capa.

As imagens devem ser enviadas como ficheiros, não como URLs. São permitidos JPG, PNG, WebP e GIF, até 5 MB por ficheiro. Cada campo de imagem aceita um ficheiro. As imagens antigas são removidas do Cloudinary quando substituídas. A conta `guest` não pode alterar o username nem a palavra-passe.

Exemplo:

```bash
curl -b cookies.txt -c cookies.txt -X PATCH \
  -F "username=joao_novo" \
  -F "avatar=@perfil.jpg" \
  -F "cover=@capa.png" \
  http://localhost:4000/api/users/me
```

Retorno `200 OK` inclui o utilizador atualizado no campo `user`, sem a palavra-passe. Se username ou email já estiverem em uso, retorna `409 Conflict`. Se nenhum campo for enviado, retorna `400 Bad Request`.

## Seguidores

Todas as rotas desta secção exigem autenticação. As relações de seguimento usam os estados `PENDING` e `ACCEPTED`.

### Enviar pedido de seguimento

```http
POST /api/users/:id/follow
```

Cria ou mantém o pedido do utilizador autenticado para o utilizador indicado.

Retornos:

- `201 Created` quando o pedido fica pendente;
- `200 OK` quando a relação já estava aceite;
- `400 Bad Request` ao tentar seguir a si próprio;
- `404 Not Found` se o utilizador não existir.

```json
{
  "follow": {
    "status": "PENDING",
    "followingId": 2
  }
}
```

### Listar pedidos recebidos

```http
GET /api/users/me/follows/requests
```

Retorna os pedidos pendentes enviados por outros utilizadores.

```json
{
  "requests": [
    {
      "id": 10,
      "status": "PENDING",
      "createdAt": "2026-12-01T12:00:00.000Z",
      "followerId": 3,
      "followingId": 1,
      "follower": {
        "id": 3,
        "username": "maria",
        "avatarUrl": "https://...",
        "bio": null
      }
    }
  ]
}
```

### Aceitar pedido recebido

```http
PATCH /api/users/:id/follow
```

O `:id` representa o utilizador que enviou o pedido. Apenas o destinatário pode aceitar.

Retorno `200 OK`:

```json
{
  "follow": {
    "status": "ACCEPTED",
    "followerId": 3
  }
}
```

### Cancelar, deixar de seguir ou recusar

```http
DELETE /api/users/:id/follow
```

O comportamento depende da relação existente:

- o utilizador autenticado pode cancelar um pedido que enviou;
- pode deixar de seguir alguém;
- pode recusar um pedido recebido.

Retorno `204 No Content`. Retorna `404 Not Found` se não existir pedido ou relação entre os utilizadores.

### Estados da relação

Os perfis e resultados da pesquisa podem incluir `followStatus` com os seguintes valores:

- `PENDING`: o utilizador autenticado enviou um pedido pendente;
- `REQUEST_RECEIVED`: o utilizador autenticado recebeu um pedido pendente;
- `ACCEPTED`: existe seguimento aceite;
- `null`: não existe relação.

## Posts

Todas as rotas desta secção exigem autenticação.

### Objeto Post

Os endpoints que retornam posts podem incluir estas relações:

```json
{
  "id": 1,
  "content": "Texto do post",
  "createdAt": "2026-11-27T12:00:00.000Z",
  "authorId": 2,
  "author": {
    "id": 2,
    "username": "joao",
    "avatarUrl": "https://..."
  },
  "images": [
    {
      "id": 10,
      "url": "https://res.cloudinary.com/...",
      "publicId": "odinbook/posts/exemplo",
      "position": 0,
      "postId": 1
    }
  ],
  "comments": [
    {
      "id": 20,
      "content": "Comentário",
      "createdAt": "2026-11-27T12:10:00.000Z",
      "authorId": 3,
      "postId": 1,
      "author": {
        "id": 3,
        "username": "maria",
        "avatarUrl": "https://..."
      }
    }
  ],
  "likes": [
    {
      "userId": 3
    }
  ],
  "_count": {
    "comments": 1,
    "likes": 1
  }
}
```

### Feed

```http
GET /api/posts/feed
```

Retorna os posts do utilizador autenticado e dos utilizadores seguidos com seguimento aceite.

Retorno `200 OK`:

```json
{
  "posts": []
}
```

Os posts são ordenados do mais recente para o mais antigo.

### Posts de um utilizador

```http
GET /api/posts/user/:userId
```

Retorno `200 OK`:

```json
{
  "posts": []
}
```

### Buscar um post

```http
GET /api/posts/:id
```

Retorno `200 OK`:

```json
{
  "post": {}
}
```

Retorna `404` se o post não existir.

### Criar post

```http
POST /api/posts
Content-Type: multipart/form-data
```

Campos:

- `content`: texto opcional, máximo 2000 caracteres.
- `images`: até 4 ficheiros.

Formatos permitidos: JPG, PNG, WebP e GIF. Cada ficheiro pode ter no máximo 5 MB.

É necessário enviar texto ou pelo menos uma imagem.

Exemplo:

```bash
curl -b cookies.txt -c cookies.txt \
  -F "content=Meu primeiro post" \
  -F "images=@imagem1.jpg" \
  -F "images=@imagem2.png" \
  http://localhost:4000/api/posts
```

Retorno `201 Created`:

```json
{
  "post": {}
}
```

### Editar post

```http
PATCH /api/posts/:id
Content-Type: multipart/form-data
```

Campos opcionais:

- `content`: novo texto, máximo 2000 caracteres.
- `images`: novos ficheiros que substituem todas as imagens existentes.

Não é permitido remover simultaneamente todo o texto e todas as imagens.

Retorno `200 OK`:

```json
{
  "post": {}
}
```

Apenas o autor pode editar. Caso contrário, retorna `403 Forbidden`.

### Eliminar post

```http
DELETE /api/posts/:id
```

Também elimina as imagens associadas no Cloudinary.

Retorno `204 No Content`.

Apenas o autor pode eliminar o post.

## Likes

### Dar like

```http
POST /api/posts/:id/like
```

Retorno `201 Created`:

```json
{
  "liked": true,
  "likes": 3
}
```

Dar like novamente não cria duplicados.

### Remover like

```http
DELETE /api/posts/:id/like
```

Retorno `200 OK`:

```json
{
  "liked": false,
  "likes": 2
}
```

## Comentários

### Listar comentários

```http
GET /api/posts/:id/comments
```

Retorno `200 OK`:

```json
{
  "comments": []
}
```

Os comentários são ordenados do mais antigo para o mais recente.

### Criar comentário

```http
POST /api/posts/:id/comments
Content-Type: application/json
```

Corpo:

```json
{
  "content": "Muito bom!"
}
```

Retorno `201 Created`:

```json
{
  "comment": {}
}
```

O comentário não pode estar vazio nem exceder 500 caracteres.

### Editar comentário

```http
PATCH /api/posts/:id/comments/:commentId
Content-Type: application/json
```

Corpo:

```json
{
  "content": "Texto atualizado"
}
```

Retorno `200 OK`:

```json
{
  "comment": {}
}
```

Apenas o autor do comentário pode editá-lo.

### Eliminar comentário

```http
DELETE /api/posts/:id/comments/:commentId
```

Pode ser eliminado pelo autor do comentário ou pelo autor do post.

Retorno `204 No Content`.

## Respostas de erro comuns

```json
{
  "error": "Mensagem explicativa"
}
```

| Código | Significado |
| --- | --- |
| `400` | Dados inválidos, ID inválido ou operação sem alterações |
| `401` | Utilizador não autenticado |
| `403` | Utilizador sem permissão |
| `404` | Recurso não encontrado |
| `409` | Username ou email já existente |
| `500` | Erro interno do servidor |

Erros de validação do Express Validator podem ser devolvidos no formato:

```json
{
  "errors": []
}
```

## Seed de deploy

O seed de deploy cria a conta `guest`, três perfis fictícios, publicações com imagens, likes, comentários e relações de seguimento para a demonstração. Pode ser executado novamente: não limpa tabelas nem recria registos já existentes. As imagens são servidas pelo Picsum e os perfis usam avatares públicos.

Execute após gerar o cliente, compilar e aplicar as migrações:

```bash
npm ci
npm run prisma:generate
npm run build
npx prisma migrate deploy
npm run seed:deploy
npm start
```

O comando `seed:deploy` exige `NODE_ENV=production` ou `ALLOW_DEPLOY_SEED=true`. O seed `npm run seed` continua reservado para desenvolvimento: apaga os dados antes de criar a base fictícia e não deve ser executado em produção.

## Desenvolvimento

```bash
npm run dev
npm run build
npm run seed
npm run prisma:generate
npm run prisma:migrate
npm start
```

O seed apaga os dados da base de dados e cria utilizadores, posts, imagens, comentários, likes e seguidores. Não deve ser executado em produção.