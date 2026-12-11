# 1. Use the exact official Node.js runtime as the base engine
FROM node:22-alpine AS base

# 2. Set the working directory inside the isolated container
WORKDIR /app

# 3. Copy dependency definitions first (allows caching for faster builds)
COPY package*.json ./
COPY prisma ./prisma/

# 4. Install all dependencies inside the container workspace
RUN npm install

# 5. Generate the Prisma Client types (fixes the build bug we saw earlier!)
RUN npx prisma generate

# 6. Copy the rest of your system source files
COPY . .

# 7. Compile the Next.js production build
RUN npm run build

# 8. Expose port 3000 so the host computer can connect to the container
EXPOSE 3000

# 9. Define the actual command that boots up your system inside the sandbox
CMD ["npm", "run", "start"]