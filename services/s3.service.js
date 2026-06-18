const AWS = require("aws-sdk");
const { v4: uuidv4 } = require("uuid");
const path = require("path");

AWS.config.update({
  accessKeyId: process.env.AWS_ACCESS_KEY_ID,
  secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
  region: process.env.AWS_REGION || "eu-north-1",
});

const s3 = new AWS.S3();

const uploadToS3 = async (fileBuffer, fileName, mimeType) => {
  const fileExt = path.extname(fileName) || ".png";
  const uniqueName = `${uuidv4()}${fileExt}`;

  const params = {
    Bucket: "mylcmbuckets",
    Key: uniqueName,
    Body: fileBuffer,
    ContentType: mimeType,
  };

  try {
    const data = await s3.upload(params).promise();
    return {
      url: data.Location,
      key: data.Key,
    };
  } catch (error) {
    throw new Error("S3 Upload Failed: " + error.message);
  }
};

module.exports = uploadToS3;
