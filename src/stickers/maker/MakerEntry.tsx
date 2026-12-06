import React from 'react';
import { useStickerPacks } from '../stickerStore';
import { StickerMaker, type StickerMakerProps } from './StickerMaker';
import { VideoMaker } from './VideoMaker';

/** Loaded on demand (React.lazy): the maker and its heavy helpers stay out of the main bundle. */
const MakerEntry: React.FC<Omit<StickerMakerProps, 'packs'>> = (props) => {
  const packs = useStickerPacks(props.uid);
  return <StickerMaker {...props} packs={packs} VideoMaker={VideoMaker} />;
};
export default MakerEntry;
