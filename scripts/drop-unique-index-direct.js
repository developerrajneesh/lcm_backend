const { MongoClient } = require("mongodb");

const uri = "mongodb://localhost:27017";
const dbName = "test";
const collectionName = "ivrrequests";

async function dropUniqueIndex() {
  const client = new MongoClient(uri);
  
  try {
    await client.connect();
    console.log("Connected to MongoDB");
    
    const db = client.db(dbName);
    const collection = db.collection(collectionName);
    
    // Get all indexes
    console.log("\n=== Current Indexes ===");
    const indexes = await collection.indexes();
    indexes.forEach(idx => {
      console.log(`Name: ${idx.name}, Keys: ${JSON.stringify(idx.key)}, Unique: ${idx.unique || false}`);
    });
    
    // Try to drop userId_1 index using different methods
    console.log("\n=== Attempting to Drop userId_1 Index ===");
    
    // Method 1: Drop by name
    try {
      const result = await collection.dropIndex("userId_1");
      console.log("✅ Successfully dropped index 'userId_1'");
    } catch (error) {
      console.log(`⚠️  Method 1 failed: ${error.message}`);
    }
    
    // Method 2: Drop by key specification
    try {
      const result = await collection.dropIndex({ userId: 1 });
      console.log("✅ Successfully dropped index using key specification");
    } catch (error) {
      console.log(`⚠️  Method 2 failed: ${error.message}`);
    }
    
    // Method 3: Use admin command
    try {
      await db.admin().command({
        dropIndexes: collectionName,
        index: "userId_1"
      });
      console.log("✅ Successfully dropped using admin command");
    } catch (error) {
      console.log(`⚠️  Method 3 failed: ${error.message}`);
    }
    
    // Method 4: List and drop any unique index on userId
    const allIndexes = await collection.indexes();
    for (const idx of allIndexes) {
      if (idx.unique && idx.key && idx.key.userId === 1 && Object.keys(idx.key).length === 1) {
        try {
          await collection.dropIndex(idx.name);
          console.log(`✅ Dropped unique index: ${idx.name}`);
        } catch (error) {
          console.log(`⚠️  Could not drop ${idx.name}: ${error.message}`);
        }
      }
    }
    
    // Final check
    console.log("\n=== Final Indexes ===");
    const finalIndexes = await collection.indexes();
    finalIndexes.forEach(idx => {
      console.log(`Name: ${idx.name}, Keys: ${JSON.stringify(idx.key)}, Unique: ${idx.unique || false}`);
    });
    
    // Recreate non-unique indexes
    console.log("\n=== Recreating Non-Unique Indexes ===");
    try {
      await collection.createIndex({ userId: 1, createdAt: -1 }, { unique: false });
      console.log("✅ Created compound index (non-unique)");
    } catch (error) {
      console.log(`⚠️  Could not create compound index: ${error.message}`);
    }
    
    try {
      await collection.createIndex({ status: 1 });
      console.log("✅ Created status index");
    } catch (error) {
      console.log(`⚠️  Could not create status index: ${error.message}`);
    }
    
    try {
      await collection.createIndex({ userId: 1, status: 1 });
      console.log("✅ Created userId+status index");
    } catch (error) {
      console.log(`⚠️  Could not create userId+status index: ${error.message}`);
    }
    
    console.log("\n✅ Process completed!");
    
  } catch (error) {
    console.error("Error:", error);
  } finally {
    await client.close();
    console.log("Disconnected from MongoDB");
  }
}

dropUniqueIndex();

