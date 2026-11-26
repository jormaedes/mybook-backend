import { Router } from "express";
import { prisma } from "../lib/prisma.js";
import type { Request, Response, NextFunction } from "express";
import { ensureAuth } from "../middleware/ensureAuth.js";

const postsRouter = Router();

postsRouter.get('/feed', ensureAuth, async (req: Request, res: Response, next: NextFunction) => {
	try {
		const user = req.user;
		if (!user) {
			return res.status(401).json({ error: "Não autorizado" });
		}

		const posts = await prisma.post.findMany({
			where: {
				author: {
					followers: {
						some: { followerId: user.id, status: "ACCEPTED" }
					}
				}
			},
			include: {
				author: {
					select: { id: true, username: true, avatarUrl: true }
				},
				images: true
			},
			orderBy: { createdAt: "desc" }
		});

		res.json({ posts });
	} catch(error) {
		next(error);
	}
});

export default postsRouter;
