const mongoose = require("mongoose");
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "../.env") });

// Connect to MongoDB
const connectDB = async (dbName = "test") => {
  try {
    // Connect to the specified database
    const mongoUri = `mongodb://localhost:27017/${dbName}`;
    await mongoose.connect(mongoUri);
    console.log("MongoDB Connected to:", mongoUri);
    console.log("Database:", mongoose.connection.db.databaseName);
  } catch (error) {
    console.error("MongoDB connection error:", error);
    process.exit(1);
  }
};

// Drop the unique index on userId
const dropUniqueIndex = async () => {
  try {
    const db = mongoose.connection.db;
    const collectionName = "ivrrequests";
    
    // Check if collection exists
    const collections = await db.listCollections().toArray();
    const collectionExists = collections.some(col => col.name === collectionName);
    
    if (!collectionExists) {
      console.log(`Collection '${collectionName}' does not exist yet. Creating it...`);
      // Create collection by inserting and deleting a dummy document
      await db.collection(collectionName).insertOne({ _id: new mongoose.Types.ObjectId() });
      await db.collection(collectionName).deleteOne({});
    }
    
    const collection = db.collection(collectionName);
    
    // Get all indexes
    const indexes = await collection.indexes();
    console.log("\nCurrent indexes:", JSON.stringify(indexes, null, 2));
    
    // Check for unique indexes on userId
    console.log("\nChecking for unique indexes...");
    for (const index of indexes) {
      console.log(`Index: ${index.name}, Unique: ${index.unique}, Keys:`, JSON.stringify(index.key));
      
      // Check if this is a unique index on userId (alone or as first key)
      if (index.unique && index.key && index.key.userId) {
        try {
          await collection.dropIndex(index.name);
          console.log(`\n✅ Dropped unique index '${index.name}' on userId`);
        } catch (error) {
          if (error.code === 27 || error.codeName === 'IndexNotFound') {
            console.log(`⚠️  Could not drop index '${index.name}': ${error.message}`);
          } else {
            console.error(`Error dropping index '${index.name}':`, error.message);
          }
        }
      }
    }
    
    // Also try dropping by name in case it exists but wasn't listed
    const indexNamesToTry = ["userId_1"];
    for (const indexName of indexNamesToTry) {
      try {
        await collection.dropIndex(indexName);
        console.log(`\n✅ Dropped index '${indexName}'`);
      } catch (error) {
        if (error.code === 27 || error.codeName === 'IndexNotFound') {
          // Index doesn't exist, that's fine
        } else {
          console.error(`Error dropping index '${indexName}':`, error.message);
        }
      }
    }
    
    // Drop and recreate compound index (non-unique)
    try {
      await collection.dropIndex("userId_1_createdAt_-1");
    } catch (e) {
      // Ignore if doesn't exist
    }
    await collection.createIndex({ userId: 1, createdAt: -1 }, { unique: false });
    console.log("✅ Created compound index on userId and createdAt (non-unique)");
    
    // Ensure status index exists
    try {
      await collection.dropIndex("status_1");
    } catch (e) {
      // Ignore if doesn't exist
    }
    await collection.createIndex({ status: 1 });
    console.log("✅ Created index on status");
    
    // Create compound index for userId + status
    try {
      await collection.dropIndex("userId_1_status_1");
    } catch (e) {
      // Ignore if doesn't exist
    }
    await collection.createIndex({ userId: 1, status: 1 });
    console.log("✅ Created compound index on userId and status");
    
    console.log("\n✅ Index cleanup completed!");
    const finalIndexes = await collection.indexes();
    console.log("\nFinal indexes:", JSON.stringify(finalIndexes, null, 2));
    process.exit(0);
  } catch (error) {
    console.error("Error dropping index:", error);
    process.exit(1);
  }
};

// Run the script for both databases
const runForDatabase = async (dbName) => {
  console.log(`\n${'='.repeat(50)}`);
  console.log(`Processing database: ${dbName}`);
  console.log('='.repeat(50));
  
  // Disconnect if already connected
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
  
  await connectDB(dbName);
  await dropUniqueIndex();
  await mongoose.disconnect();
};

// Run for both test and lcm databases
(async () => {
  try {
    await runForDatabase("test");
    await runForDatabase("lcm");
    console.log("\n✅ All databases processed!");
    process.exit(0);
  } catch (error) {
    console.error("Error:", error);
    process.exit(1);
  }
})();

