import mongoose from 'mongoose';

export async function connectDb(uri: string) {
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
  // Build indexes up front: several of them enforce uniqueness.
  await Promise.all(Object.values(mongoose.models).map((model) => model.init()));
}

export const disconnectDb = () => mongoose.disconnect();
export const isDbReady = () => mongoose.connection.readyState === mongoose.ConnectionStates.connected;
