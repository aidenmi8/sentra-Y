'use client';
import { Network } from 'lucide-react';
import { openMaia,useMaiaLocal,useMaiaOpen } from '@/lib/maia-client';
export default function MaiaToggle(){
  const local=useMaiaLocal(),open=useMaiaOpen();
  return local?<button type="button" aria-pressed={open} onClick={()=>openMaia(!open)}
    className="flex items-center gap-2 rounded px-2 py-2 text-xs text-cyan-200 hover:bg-white/10"><Network size={16}/> Maia Network</button>:null;
}
