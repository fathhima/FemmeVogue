// Replace the old unique index without deleting or modifying user documents.
// Run once for each database, before starting the updated application.
const path = require('path');
const mongoose = require('mongoose');

require('dotenv').config({ path: path.join(__dirname, '..', 'src', '.env') });

async function migrate() {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is not configured.');

  await mongoose.connect(process.env.MONGODB_URI, {
    autoIndex: false,
    serverSelectionTimeoutMS: 10000,
  });

  const users = mongoose.connection.db.collection('users');
  const collections = await mongoose.connection.db.listCollections({ name: 'users' }).toArray();
  if (collections.length === 0) {
    console.log('No users collection exists yet; Mongoose will create the new index on startup.');
    return;
  }

  const indexes = await users.indexes();
  const legacy = indexes.find(index => index.name === 'googleId_1');
  if (legacy && (
    JSON.stringify(legacy.key) !== JSON.stringify({ googleId: 1 }) ||
    legacy.unique !== true || legacy.sparse || legacy.partialFilterExpression
  )) {
    throw new Error('The googleId_1 index has unexpected options. No index was removed.');
  }

  // Build the replacement first, preserving uniqueness throughout the migration.
  // This also stops safely if existing Google IDs contain duplicates.
  await users.createIndex({ googleId: 1 }, {
    name: 'googleId_unique_string',
    unique: true,
    partialFilterExpression: { googleId: { $type: 'string' } },
  });

  if (legacy) {
    await users.dropIndex('googleId_1');
    console.log('Replaced the legacy Google ID index.');
  } else {
    console.log('The Google ID index is already up to date.');
  }
}

migrate()
  .catch(error => {
    console.error('Google ID index migration failed:', error.message);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
