import React, { useState } from 'react';
import type { Sticker } from '../stickerStore';
import MakerEntry from '../maker/MakerEntry';
import { StickerManager } from './StickerManager';

/** «ملصقاتي» / admin «الملصقات», loaded on demand, with the maker for «عدّله». */
const ManagerEntry: React.FC<React.ComponentProps<typeof StickerManager>> = (props) => {
  const [edit, setEdit] = useState<Sticker | null>(null);
  return (
    <>
      <StickerManager {...props} onEdit={(s) => setEdit(s)} />
      {edit && <MakerEntry uid={props.uid} isAdmin={props.isAdmin} edit={edit} onClose={() => setEdit(null)} />}
    </>
  );
};
export default ManagerEntry;
