const { MongoClient } = require("mongodb");

const uri = "mongodb://localhost:27017";
const dbName = "test";
const collectionName = "ivrrequests";

async function recreateIndexes() {
  const client = new MongoClient(uri);
  
  try {
    await client.connect();
    console.log("Connected to MongoDB");
    
    const db = client.db(dbName);
    const collection = db.collection(collectionName);
    
    console.log("\n=== Step 1: Dropping ALL indexes (except _id_) ===");
    const indexes = await collection.indexes();
    
    for (const idx of indexes) {
      if (idx.name !== "_id_") {
        try {
          await collection.dropIndex(idx.name);
          console.log(`✅ Dropped index: ${idx.name}`);
        } catch (error) {
          console.log(`⚠️  Could not drop ${idx.name}: ${error.message}`);
        }
      }
    }
    
    console.log("\n=== Step 2: Creating new non-unique indexes ===");
    
    // Create compound index (non-unique)
    try {
      await collection.createIndex(
        { userId: 1, createdAt: -1 },
        { unique: false, name: "userId_1_createdAt_-1" }
      );
      console.log("✅ Created: userId_1_createdAt_-1 (non-unique)");
    } catch (error) {
      console.log(`⚠️  Error: ${error.message}`);
    }
    
    // Create status index
    try {
      await collection.createIndex(
        { status: 1 },
        { unique: false, name: "status_1" }
      );
      console.log("✅ Created: status_1");
    } catch (error) {
      console.log(`⚠️  Error: ${error.message}`);
    }
    
    // Create compound index for userId + status
    try {
      await collection.createIndex(
        { userId: 1, status: 1 },
        { unique: false, name: "userId_1_status_1" }
      );
      console.log("✅ Created: userId_1_status_1 (non-unique)");
    } catch (error) {
      console.log(`⚠️  Error: ${error.message}`);
    }
    
    console.log("\n=== Step 3: Verifying final indexes ===");
    const finalIndexes = await collection.indexes();
    finalIndexes.forEach(idx => {
      const uniqueStatus = idx.unique ? "UNIQUE" : "non-unique";
      console.log(`  ${idx.name}: ${JSON.stringify(idx.key)} (${uniqueStatus})`);
    });
    
    // Check if any unique index on userId still exists
    const hasUniqueUserId = finalIndexes.some(
      idx => idx.unique && idx.key && idx.key.userId === 1 && Object.keys(idx.key).length === 1
    );
    
    if (hasUniqueUserId) {
      console.log("\n❌ WARNING: A unique index on userId still exists!");
      console.log("You may need to manually drop it using MongoDB shell:");
      console.log(`  db.${collectionName}.dropIndex("userId_1")`);
    } else {
      console.log("\n✅ SUCCESS: No unique index on userId found!");
      console.log("Users can now re-apply after rejection.");
    }
    
  } catch (error) {
    console.error("Error:", error);
  } finally {
    await client.close();
    console.log("\nDisconnected from MongoDB");
  }
}

recreateIndexes();

