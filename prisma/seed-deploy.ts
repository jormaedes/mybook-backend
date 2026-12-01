import "dotenv/config";
import { prisma } from "../src/lib/prisma.js";

const demoUsers = [
	{
		username: "mybook.demo.ana",
		email: "mybook.demo.ana@example.com",
		bio: "Gosto de fotografia, livros e passeios ao ar livre.",
		avatarUrl: "https://i.pravatar.cc/150?img=47",
	},
	{
		username: "mybook.demo.bruno",
		email: "mybook.demo.bruno@example.com",
		bio: "A partilhar pequenas ideias do dia a dia.",
		avatarUrl: "https://i.pravatar.cc/150?img=12",
	},
	{
		username: "mybook.demo.clara",
		email: "mybook.demo.clara@example.com",
		bio: "Leitora, viajante e curiosa por natureza.",
		avatarUrl: "https://i.pravatar.cc/150?img=32",
	},
];

const demoPosts = [
	{
		username: "guest",
		content: "Bem-vindo ao MyBook! Este perfil de demonstração já tem algumas publicações para explorares.",
		imageUrl: "https://picsum.photos/seed/mybook-demo-welcome/900/600",
	},
	{
		username: "mybook.demo.ana",
		content: "Uma manhã tranquila, um café e tempo para voltar àquele livro que estava à espera.",
		imageUrl: "https://picsum.photos/seed/mybook-demo-ana-1/900/600",
	},
	{
		username: "mybook.demo.ana",
		content: "Encontrei um novo lugar favorito para passear ao fim da tarde.",
		imageUrl: "https://picsum.photos/seed/mybook-demo-ana-2/900/600",
	},
	{
		username: "mybook.demo.bruno",
		content: "A melhor parte de aprender algo novo é perceber quantas coisas ainda faltam descobrir.",
		imageUrl: "https://picsum.photos/seed/mybook-demo-bruno-1/900/600",
	},
	{
		username: "mybook.demo.clara",
		content: "Guardei este momento para me lembrar de abrandar um pouco.",
		imageUrl: "https://picsum.photos/seed/mybook-demo-clara-1/900/600",
	},
];

async function ensureUser(userData: (typeof demoUsers)[number] | {
	username: string;
	email: string;
	bio: string;
	avatarUrl: string;
	isGuest: boolean;
}) {
	return prisma.user.upsert({
		where: { username: userData.username },
		create: userData,
		update: {},
	});
}

async function main() {
	if (process.env.NODE_ENV !== "production" && process.env.ALLOW_DEPLOY_SEED !== "true") {
		throw new Error("Este seed está reservado para deploy. Define NODE_ENV=production ou ALLOW_DEPLOY_SEED=true.");
	}

	const guest = await ensureUser({
		username: "guest",
		email: "guest@odinbook.dev",
		bio: "Conta de demonstração para convidados.",
		avatarUrl: "https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=150",
		isGuest: true,
	});

	const users = new Map<string, number>([[guest.username, guest.id]]);
	for (const userData of demoUsers) {
		const user = await ensureUser(userData);
		users.set(user.username, user.id);
	}

	const posts = new Map<string, number>();
	for (const [index, postData] of demoPosts.entries()) {
		const authorId = users.get(postData.username);
		if (authorId === undefined) throw new Error(`Utilizador de demonstração não encontrado: ${postData.username}`);

		let post = await prisma.post.findFirst({
			where: { authorId, content: postData.content },
			select: { id: true },
		});

		if (!post) {
			post = await prisma.post.create({
				data: {
					content: postData.content,
					authorId,
					images: {
						create: [{ url: postData.imageUrl, position: 0 }],
					},
				},
				select: { id: true },
			});
		}

		posts.set(`post-${index}`, post.id);
	}

	for (const userData of demoUsers) {
		const followerId = users.get("guest");
		const followingId = users.get(userData.username);
		if (followerId === undefined || followingId === undefined) continue;

		await prisma.follow.upsert({
			where: { followerId_followingId: { followerId, followingId } },
			create: { followerId, followingId, status: "ACCEPTED" },
			update: { status: "ACCEPTED" },
		});
	}

	const welcomePostId = posts.get("post-0");
	if (welcomePostId !== undefined) {
		for (const [index, userData] of demoUsers.entries()) {
			const authorId = users.get(userData.username);
			if (authorId === undefined) continue;

			await prisma.like.upsert({
				where: { userId_postId: { userId: authorId, postId: welcomePostId } },
				create: { userId: authorId, postId: welcomePostId },
				update: {},
			});

			const content = [
				"Bem-vindo! Espero que gostes de explorar a comunidade.",
				"Já há algumas publicações para começar a conversa.",
				"Que bom ter-te por aqui!",
			][index];
			const commentExists = await prisma.comment.findFirst({
				where: { postId: welcomePostId, authorId, content },
				select: { id: true },
			});
			if (!commentExists) {
				await prisma.comment.create({ data: { postId: welcomePostId, authorId, content } });
			}
		}
	}

	const pendingFollowerId = users.get("mybook.demo.clara");
	if (pendingFollowerId !== undefined) {
		await prisma.follow.upsert({
			where: {
				followerId_followingId: { followerId: pendingFollowerId, followingId: guest.id },
			},
			create: { followerId: pendingFollowerId, followingId: guest.id, status: "PENDING" },
			update: { status: "PENDING" },
		});
	}

	console.log(`Seed de deploy concluído: ${users.size} utilizadores e ${posts.size} publicações.`);
}

main()
	.catch((error) => {
		console.error(error);
		process.exitCode = 1;
	})
	.finally(async () => {
		await prisma.$disconnect();
	});