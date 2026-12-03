export function analysisSnapshot(id: string): { url: string; freshFor: number } | null {
  const fl = /^fl511-(\d{1,8})$/.exec(id);
  if (fl) return { url: `https://fl511.com/map/Cctv/${fl[1]}`, freshFor: 60 };
  const madrid = /^madrid-(\d{1,8})$/.exec(id);
  return madrid ? { url: `https://informo.madrid.es/cameras/Camara${madrid[1]}.jpg`, freshFor: 300 } : null;
}
