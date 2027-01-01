import sharp from "sharp";

// Loaded once by the unpacked launcher. SEA builds cannot resolve native addons.
export async function encodePreview({image,width,height}){
  const png=Buffer.from(image.slice("data:image/png;base64,".length),"base64");
  if(width*height>16777216||png.length<24||png.readUInt32BE(16)!==width||png.readUInt32BE(20)!==height)
    throw Error("Preview dimensions disagree");
  // Drop window alpha before scaling to avoid premultiplication of the full frame.
  const rgb=await sharp(png,{limitInputPixels:16777216}).removeAlpha().toColourspace("srgb").raw().toBuffer();
  const {data,info}=await sharp(rgb,{raw:{width,height,channels:3}})
    .resize(1280,null,{kernel:"nearest",withoutEnlargement:true})
    .jpeg({quality:76,optimiseCoding:false}).toBuffer({resolveWithObject:true});
  return {image:"data:image/jpeg;base64,"+data.toString("base64"),imageWidth:info.width,imageHeight:info.height};
}
