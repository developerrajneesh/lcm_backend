const mongoose = require("mongoose");
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "../.env") });

// Connect to MongoDB
const connectDB = async (dbName = "test") => {
  try {
    const mongoUri = `mongodb://localhost:27017/${dbName}`;
    await mongoose.connect(mongoUri);
    console.log("MongoDB Connected to:", mongoUri);
    console.log("Database:", mongoose.connection.db.databaseName);
  } catch (error) {
    console.error("MongoDB connection error:", error);
    process.exit(1);
  }
};

// Force drop the unique index
const forceDropUniqueIndex = async () => {
  try {
    const db = mongoose.connection.db;
    const collection = db.collection("ivrrequests");
    
    console.log("\n=== Attempting to drop unique index on userId ===");
    
    // Method 1: Try dropping by name
    try {
      await collection.dropIndex("userId_1");
      console.log("✅ Successfully dropped index 'userId_1'");
    } catch (error) {
      console.log(`⚠️  Could not drop 'userId_1': ${error.message}`);
    }
    
    // Method 2: Try dropping by key pattern
    try {
      await collection.dropIndex({ userId: 1 });
      console.log("✅ Successfully dropped index with pattern { userId: 1 }");
    } catch (error) {
      console.log(`⚠️  Could not drop by pattern: ${error.message}`);
    }
    
    // Method 3: List all indexes and try to drop unique ones
    const indexes = await collection.indexes();
    console.log("\nAll current indexes:");
    for (const index of indexes) {
      console.log(`  - ${index.name}: ${JSON.stringify(index.key)} (unique: ${index.unique || false})`);
      
      // If it's a unique index on just userId, drop it
      if (index.unique && index.key && Object.keys(index.key).length === 1 && index.key.userId) {
        try {
          await collection.dropIndex(index.name);
          console.log(`  ✅ Dropped unique index: ${index.name}`);
        } catch (error) {
          console.log(`  ⚠️  Could not drop ${index.name}: ${error.message}`);
        }
      }
    }
    
    // Method 4: Use runCommand to drop index
    try {
      await db.command({
        dropIndexes: "ivrrequests",
        index: "userId_1"
      });
      console.log("✅ Successfully dropped using runCommand");
    } catch (error) {
      console.log(`⚠️  Could not drop using runCommand: ${error.message}`);
    }
    
    // Verify final state
    console.log("\n=== Final Index State ===");
    const finalIndexes = await collection.indexes();
    for (const index of finalIndexes) {
      console.log(`  - ${index.name}: ${JSON.stringify(index.key)} (unique: ${index.unique || false})`);
    }
    
    // Ensure non-unique indexes exist
    console.log("\n=== Creating non-unique indexes ===");
    try {
      await collection.createIndex({ userId: 1, createdAt: -1 }, { unique: false, background: true });
      console.log("✅ Created compound index (non-unique)");
    } catch (error) {
      console.log(`⚠️  Could not create compound index: ${error.message}`);
    }
    
    console.log("\n✅ Process completed!");
    process.exit(0);
  } catch (error) {
    console.error("Error:", error);
    process.exit(1);
  }
};

// Run for test database
(async () => {
  await connectDB("test");
  await forceDropUniqueIndex();
  await mongoose.disconnect();
})();

