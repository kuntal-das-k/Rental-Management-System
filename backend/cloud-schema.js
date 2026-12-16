const fs = require('node:fs');

// Derive the hosted schema from the same models used by SQLite development and tests.
const schema = fs.readFileSync('prisma/schema.prisma', 'utf8');
const cloud = schema.replace(/datasource db\s*\{[^}]+\}/, `datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}`);
if (cloud === schema) throw new Error('Could not configure PostgreSQL datasource');
fs.writeFileSync('prisma/cloud.prisma', cloud);
