import mongoose from 'mongoose';
import { env } from './config/env.js';

/** npm run platform-admin -- name@company.com [--remove]. Only somebody with access to the server can run this, which is the point. */
const [email, option] = process.argv.slice(2);
if (!email || (option && option !== '--remove')) {
  console.error('Usage: npm run platform-admin -- name@company.com [--remove]');
  process.exit(1);
}
await mongoose.connect(env.MONGO_URI, { serverSelectionTimeoutMS: 5000 });
const users = mongoose.connection.collection('users'); // below the models, so that nothing else in the database is touched
const { matchedCount } = await users.updateOne({ email: email.trim().toLowerCase() }, { $set: { platformAdmin: option !== '--remove' } });
console.log(!matchedCount ? 'No account has this email address. Create it in the app first.' : option ? `${email} is no longer a platform admin.` : `${email} is now a platform admin. Reload the app to see the Platform Admin Panel.`);
await mongoose.disconnect();
process.exit(matchedCount ? 0 : 1);
