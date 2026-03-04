"use client";

import React, { useState, useRef, useEffect, useCallback } from 'react';
import { Upload, Scissors, Plus, Trash2, ChevronRight, ChevronLeft, Move, ListChecks, CheckCircle2, History } from 'lucide-react';
import Tesseract from 'tesseract.js';
import JSZip from 'jszip';

interface Line {
  id: string;
  pos: number; // percentage (0-100)
  type: 'h' | 'v';
}

interface ImageItem {
  id: string;
  name: string;
  data: string;
  status: 'pending' | 'processed';
}

export default function CatalogSlicer() {
  const [queue, setQueue] = useState<ImageItem[]>([]);
  const [index, setIndex] = useState(0);
  const [hLines, setHLines] = useState<Line[]>([]);
  const [vLines, setVLines] = useState<Line[]>([]);
  const [selectedLine, setSelectedLine] = useState<string | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [progress, setProgress] = useState(0);
  const [imgDims, setImgDims] = useState({ width: 0, height: 0, top: 0, left: 0 });

  const containerRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);

  const currentImage = queue[index] || null;

  // Precision Update: Calculate image placement for zoom-invariant mapping
  const updateImgDims = useCallback(() => {
    if (!imgRef.current || !containerRef.current) return;
    const img = imgRef.current;

    // Use getBoundingClientRect to get the actual rendered size on screen
    const rect = img.getBoundingClientRect();

    setImgDims({
      width: rect.width,
      height: rect.height,
      top: rect.top,
      left: rect.left
    });
  }, []);

  useEffect(() => {
    const observer = new ResizeObserver(updateImgDims);
    if (containerRef.current) observer.observe(containerRef.current);
    window.addEventListener('scroll', updateImgDims);
    window.addEventListener('resize', updateImgDims);
    return () => {
      observer.disconnect();
      window.removeEventListener('scroll', updateImgDims);
      window.removeEventListener('resize', updateImgDims);
    };
  }, [updateImgDims]);

  const addLine = (type: 'h' | 'v') => {
    const newLine: Line = {
      id: Math.random().toString(36).substr(2, 9),
      pos: 50,
      type
    };
    if (type === 'h') setHLines(prev => [...prev, newLine]);
    else setVLines(prev => [...prev, newLine]);
    setSelectedLine(newLine.id);
  };

  const deleteLine = (id: string) => {
    setHLines(prev => prev.filter(l => l.id !== id));
    setVLines(prev => prev.filter(l => l.id !== id));
    if (selectedLine === id) setSelectedLine(null);
  };

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length > 0) {
      Promise.all(files.map(file => new Promise<ImageItem>((resolve) => {
        const reader = new FileReader();
        reader.onload = (event) => resolve({
          id: Math.random().toString(36).substr(2, 9),
          name: file.name,
          data: event.target?.result as string,
          status: 'pending'
        });
        reader.readAsDataURL(file);
      }))).then(items => {
        setQueue(prev => [...prev, ...items]);
      });
    }
  };

  const handleDrag = useCallback((e: React.MouseEvent | React.TouchEvent, id: string) => {
    const line = [...hLines, ...vLines].find(l => l.id === id);
    if (!line) return;

    const move = (moveEvent: MouseEvent | TouchEvent) => {
      if (!imgRef.current) return;

      // Precision Fix: Use the live bounding rect of the image to handle zoom and scrolls
      const rect = imgRef.current.getBoundingClientRect();
      const clientX = 'touches' in moveEvent ? moveEvent.touches[0].clientX : moveEvent.clientX;
      const clientY = 'touches' in moveEvent ? moveEvent.touches[0].clientY : moveEvent.clientY;

      let newPos;
      if (line.type === 'v') {
        newPos = ((clientX - rect.left) / rect.width) * 100;
      } else {
        newPos = ((clientY - rect.top) / rect.height) * 100;
      }

      const clampedPos = Math.max(0, Math.min(100, newPos));

      if (line.type === 'v') {
        setVLines(prev => prev.map(l => l.id === id ? { ...l, pos: clampedPos } : l));
      } else {
        setHLines(prev => prev.map(l => l.id === id ? { ...l, pos: clampedPos } : l));
      }
    };

    const stop = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', stop);
      window.removeEventListener('touchmove', move);
      window.removeEventListener('touchend', stop);
    };

    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', stop);
    window.addEventListener('touchmove', move);
    window.addEventListener('touchend', stop);
  }, [hLines, vLines]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!selectedLine) return;
      const isH = hLines.some(l => l.id === selectedLine);
      const isV = vLines.some(l => l.id === selectedLine);
      if (!isH && !isV) return;

      let delta = 0;
      if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') delta = -0.1;
      if (e.key === 'ArrowDown' || e.key === 'ArrowRight') delta = 0.1;
      if (e.shiftKey) delta *= 10;

      if (delta !== 0) {
        if (isH) setHLines(prev => prev.map(l => l.id === selectedLine ? { ...l, pos: Math.max(0, Math.min(100, l.pos + delta)) } : l));
        if (isV) setVLines(prev => prev.map(l => l.id === selectedLine ? { ...l, pos: Math.max(0, Math.min(100, l.pos + delta)) } : l));
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedLine, hLines, vLines]);

  const handleSlicing = async () => {
    if (!imgRef.current || !currentImage) return;
    setIsProcessing(true);
    setProgress(0);

    const zip = new JSZip();
    const img = imgRef.current;

    const hSorted = [...hLines.map(l => l.pos), 0, 100].sort((a, b) => a - b);
    const vSorted = [...vLines.map(l => l.pos), 0, 100].sort((a, b) => a - b);

    const total = (hSorted.length - 1) * (vSorted.length - 1);
    let count = 0;

    for (let i = 0; i < hSorted.length - 1; i++) {
      for (let j = 0; j < vSorted.length - 1; j++) {
        const y1 = Math.round((hSorted[i] / 100) * img.naturalHeight);
        const y2 = Math.round((hSorted[i + 1] / 100) * img.naturalHeight);
        const x1 = Math.round((vSorted[j] / 100) * img.naturalWidth);
        const x2 = Math.round((vSorted[j + 1] / 100) * img.naturalWidth);

        const w = x2 - x1;
        const h = y2 - y1;

        // Constraint Fix: Margin Filtering
        // Increased threshold to 30px to avoid thin slivers
        const minWidth = 30;
        const minHeight = 30;
        if (w < minWidth || h < minHeight) {
          count++;
          setProgress(Math.round((count / total) * 100));
          continue;
        }

        const tempCanvas = document.createElement('canvas');
        tempCanvas.width = Math.round(w);
        tempCanvas.height = Math.round(h);
        const tCtx = tempCanvas.getContext('2d');
        if (!tCtx) continue;

        tCtx.drawImage(img, x1, y1, w, h, 0, 0, tempCanvas.width, tempCanvas.height);

        // Blank Image Check: If the segment is 99% white, it's a margin
        const imageData = tCtx.getImageData(0, 0, tempCanvas.width, tempCanvas.height).data;
        let nonWhitePixels = 0;
        for (let p = 0; p < imageData.length; p += 4) {
          // Check if pixel is not white (R, G, or B is below 250)
          if (imageData[p] < 250 || imageData[p + 1] < 250 || imageData[p + 2] < 250) {
            nonWhitePixels++;
          }
        }

        // If less than 0.5% of pixels are non-white, it's likely a blank margin
        if (nonWhitePixels < (tempCanvas.width * tempCanvas.height * 0.005)) {
          count++;
          setProgress(Math.round((count / total) * 100));
          continue;
        }

        // OCR reference
        const ocrCanvas = document.createElement('canvas');
        const ocrH = Math.min(tempCanvas.height * 0.25, 120);
        ocrCanvas.width = tempCanvas.width;
        ocrCanvas.height = ocrH;
        const ocrCtx = ocrCanvas.getContext('2d');
        let fileName = `item_r${i}_c${j}`;

        if (ocrCtx) {
          ocrCtx.drawImage(tempCanvas, 0, tempCanvas.height - ocrH, tempCanvas.width, ocrH, 0, 0, tempCanvas.width, ocrH);
          try {
            const { data: { text } } = await Tesseract.recognize(ocrCanvas.toDataURL(), 'eng');
            const match = text.match(/\d{2}-\d{4}/);
            if (match) fileName = match[0];
          } catch (e) {
            console.error("OCR Error", e);
          }
        }

        const dataUrl = tempCanvas.toDataURL('image/png');
        zip.file(`${fileName}.png`, dataUrl.split(',')[1], { base64: true });

        count++;
        setProgress(Math.round((count / total) * 100));
      }
    }

    const content = await zip.generateAsync({ type: 'blob' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(content);
    link.download = `${currentImage.name.split('.')[0]}_sliced.zip`;
    link.click();

    // Persistence Fix: Mark as processed but keep in queue
    setQueue(prev => prev.map((item, i) => i === index ? { ...item, status: 'processed' } : item));

    // Auto-advance to next pending if possible
    const nextPending = queue.findIndex((item, i) => i > index && item.status === 'pending');
    if (nextPending !== -1) {
      setIndex(nextPending);
    } else if (index < queue.length - 1) {
      setIndex(prev => prev + 1);
    }

    setIsProcessing(false);
    setProgress(0);
  };

  return (
    <div className="flex flex-col h-screen bg-slate-950 text-slate-100 p-6 gap-6 font-sans overflow-hidden">
      <header className="flex justify-between items-center bg-slate-900 p-4 rounded-xl border border-slate-800 shadow-2xl">
        <div className="flex flex-col">
          <h1 className="text-2xl font-bold bg-gradient-to-r from-blue-400 to-cyan-300 bg-clip-text text-transparent italic tracking-tight leading-none mb-1">
            THE CATALOG SLICER
          </h1>
          {queue.length > 0 && (
            <div className="flex items-center gap-2">
              <span className="text-[10px] text-slate-500 font-mono uppercase tracking-[0.2em]">
                {index + 1} / {queue.length} — {queue[index].name}
              </span>
              {queue[index].status === 'processed' && (
                <span className="flex items-center gap-1 text-[9px] text-cyan-400 font-bold px-1.5 py-0.5 rounded bg-cyan-400/10 uppercase tracking-widest">
                  <CheckCircle2 size={10} /> Déjà coupé
                </span>
              )}
            </div>
          )}
        </div>

        <div className="flex gap-3">
          <label className="flex items-center gap-2 bg-blue-600 hover:bg-blue-500 px-4 py-2 rounded-lg cursor-pointer transition-all active:scale-95 text-sm font-medium">
            <Upload size={18} />
            Importer Dossier
            <input type="file" className="hidden" accept="image/*" multiple onChange={handleImageUpload} />
          </label>
          <div className="h-10 w-px bg-slate-800 mx-2" />
          <button
            onClick={() => addLine('h')}
            className="flex items-center gap-2 bg-slate-800 hover:bg-slate-700 px-4 py-2 rounded-lg transition-all active:scale-95 text-sm font-medium border border-slate-700"
          >
            <Plus size={18} />
            Ligne H
          </button>
          <button
            onClick={() => addLine('v')}
            className="flex items-center gap-2 bg-slate-800 hover:bg-slate-700 px-4 py-2 rounded-lg transition-all active:scale-95 text-sm font-medium border border-slate-700"
          >
            <Plus size={18} />
            Ligne V
          </button>
          <button
            onClick={handleSlicing}
            disabled={!currentImage || isProcessing}
            className="flex items-center gap-2 bg-cyan-500 hover:bg-cyan-400 disabled:opacity-50 disabled:cursor-not-allowed px-6 py-2 rounded-lg transition-all active:scale-95 text-sm font-bold text-slate-950 ml-4 shadow-[0_0_20px_rgba(34,211,238,0.2)]"
          >
            {isProcessing ? `Traitement ${progress}%` : <><Scissors size={18} /> COUPER & SUIVANT</>}
          </button>
        </div>
      </header>

      <main className="flex-1 overflow-hidden flex gap-6">
        <div
          ref={containerRef}
          className="flex-1 bg-slate-900 rounded-xl border border-slate-800 relative overflow-auto shadow-inner flex items-center justify-center p-12"
        >
          {currentImage ? (
            <div
              className="relative shadow-2xl transition-all duration-300 inline-block bg-white/5"
            >
              <img
                ref={imgRef}
                src={currentImage.data}
                alt="Catalog"
                onLoad={updateImgDims}
                className="block max-h-[calc(100vh-240px)] w-auto h-auto pointer-events-none select-none"
              />

              {/* Highlights for Cards (Pokemon Style) */}
              {(() => {
                const hSorted = [...hLines.map(l => l.pos), 0, 100].sort((a, b) => a - b);
                const vSorted = [...vLines.map(l => l.pos), 0, 100].sort((a, b) => a - b);
                return hSorted.slice(0, -1).map((y, i) => (
                  vSorted.slice(0, -1).map((x, j) => {
                    // Margin threshold for visual preview (match logic)
                    const isMargin = ((vSorted[j + 1] - x) < 2) || ((hSorted[i + 1] - y) < 2);
                    return (
                      <div
                        key={`card-${i}-${j}`}
                        className={`absolute transition-all group pointer-events-none ${isMargin ? 'bg-red-500/5' : 'hover:bg-cyan-400/10'}`}
                        style={{
                          top: `${y}%`,
                          left: `${x}%`,
                          width: `${vSorted[j + 1] - x}%`,
                          height: `${hSorted[i + 1] - y}%`
                        }}
                      >
                        {!isMargin && <div className="absolute inset-0 bg-gradient-to-tr from-cyan-400/0 via-white/0 to-cyan-400/10 opacity-0 group-hover:opacity-100 transition-opacity" />}
                        {isMargin && <div className="absolute top-1 left-1 text-[6px] text-red-500/40 uppercase font-bold">MARGE</div>}
                      </div>
                    );
                  })
                ));
              })()}

              {/* Grid Lines (The Blades) */}
              {hLines.map(line => (
                <div
                  key={line.id}
                  onMouseDown={(e) => { setSelectedLine(line.id); handleDrag(e, line.id); }}
                  className={`absolute left-0 right-0 h-4 cursor-ns-resize group -translate-y-1/2 flex items-center ${selectedLine === line.id ? 'z-50' : 'z-40'}`}
                  style={{ top: `${line.pos}%` }}
                >
                  <div className={`h-0.5 w-full transition-all ${selectedLine === line.id ? 'bg-cyan-400 shadow-[0_0_15px_#22d3ee]' : 'bg-red-500/80 group-hover:bg-red-400'}`} />
                  {selectedLine === line.id && (
                    <div className="absolute left-full ml-4 top-1/2 -translate-y-1/2 bg-cyan-500 text-slate-950 p-1.5 rounded-full shadow-lg">
                      <Move size={14} />
                    </div>
                  )}
                </div>
              ))}
              {vLines.map(line => (
                <div
                  key={line.id}
                  onMouseDown={(e) => { setSelectedLine(line.id); handleDrag(e, line.id); }}
                  className={`absolute top-0 bottom-0 w-4 cursor-ew-resize group -translate-x-1/2 flex justify-center ${selectedLine === line.id ? 'z-50' : 'z-40'}`}
                  style={{ left: `${line.pos}%` }}
                >
                  <div className={`w-0.5 h-full transition-all ${selectedLine === line.id ? 'bg-cyan-400 shadow-[0_0_15px_#22d3ee]' : 'bg-blue-500/80 group-hover:bg-blue-400'}`} />
                </div>
              ))}
            </div>
          ) : (
            <div className="text-slate-500 flex flex-col items-center gap-6 animate-pulse">
              <div className="p-8 rounded-full bg-slate-800/50 border border-slate-700/50 border-dashed">
                <Upload size={64} className="text-slate-600" />
              </div>
              <div className="text-center">
                <p className="text-lg font-medium text-slate-300">Prêt pour la découpe</p>
                <p className="text-sm text-slate-500">Importez vos images JPG pour commencer le batch</p>
              </div>
            </div>
          )}
        </div>

        <aside className="w-80 bg-slate-900 rounded-xl border border-slate-800 p-6 flex flex-col gap-6 shadow-2xl overflow-hidden">
          <section className="flex-1 flex flex-col min-h-0">
            <div className="flex items-center gap-2 mb-4 text-slate-400">
              <History size={16} />
              <h3 className="text-xs font-bold uppercase tracking-widest text-slate-400">File de travail</h3>
            </div>

            <div className="flex-1 overflow-y-auto pr-2 custom-scrollbar flex flex-col gap-4">
              {queue.length === 0 && <p className="text-slate-600 text-sm italic py-4">Aucune image chargée</p>}

              {/* Active Queue */}
              {queue.some(i => i.status === 'pending') && (
                <div className="space-y-2">
                  <h4 className="text-[9px] font-bold text-slate-600 uppercase tracking-widest px-2">À traiter</h4>
                  {queue.map((item, i) => item.status === 'pending' && (
                    <button
                      key={item.id}
                      onClick={() => setIndex(i)}
                      className={`w-full flex items-center gap-3 p-3 rounded-lg border text-left transition-all ${index === i
                        ? 'bg-blue-500/10 border-blue-500/50 text-blue-100'
                        : 'bg-slate-800/30 border-slate-800 text-slate-500 hover:border-slate-700 hover:text-slate-300'
                        }`}
                    >
                      <span className={`text-[10px] font-mono ${index === i ? 'text-blue-400' : 'text-slate-600'}`}>0{i + 1}</span>
                      <span className="text-xs truncate font-medium">{item.name}</span>
                    </button>
                  ))}
                </div>
              )}

              {/* Already Sliced */}
              {queue.some(i => i.status === 'processed') && (
                <div className="space-y-2">
                  <h4 className="text-[9px] font-bold text-slate-600 uppercase tracking-widest px-2">Déjà découpées</h4>
                  {queue.map((item, i) => item.status === 'processed' && (
                    <button
                      key={item.id}
                      onClick={() => setIndex(i)}
                      className={`w-full flex items-center gap-3 p-2.5 rounded-lg border text-left transition-all ${index === i
                        ? 'bg-cyan-500/10 border-cyan-500/50 text-cyan-50'
                        : 'bg-slate-900/50 border-slate-800/50 text-slate-700 hover:border-slate-700 hover:text-slate-500'
                        }`}
                    >
                      <CheckCircle2 size={12} className={index === i ? 'text-cyan-400' : 'text-slate-700'} />
                      <span className="text-[10px] truncate font-medium">{item.name}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </section>

          <section className="bg-slate-950 p-4 rounded-lg border border-slate-800 shadow-inner">
            <div className="flex justify-between mb-4">
              <button
                onClick={() => setIndex(prev => Math.max(0, prev - 1))}
                disabled={index === 0}
                className="p-2 bg-slate-800 rounded-lg hover:bg-slate-700 disabled:opacity-30 transition-colors"
              >
                <ChevronLeft size={18} />
              </button>
              <div className="flex flex-col items-center">
                <span className="text-[10px] font-bold text-slate-600 uppercase tracking-widest">Navigation</span>
                <span className="text-xs font-mono">{index + 1} / {queue.length || 0}</span>
              </div>
              <button
                onClick={() => setIndex(prev => Math.min(queue.length - 1, prev + 1))}
                disabled={index >= queue.length - 1}
                className="p-2 bg-slate-800 rounded-lg hover:bg-slate-700 disabled:opacity-30 transition-colors"
              >
                <ChevronRight size={18} />
              </button>
            </div>
            <div className="space-y-3">
              <div className="flex justify-between items-center text-[10px] text-slate-500 border-t border-slate-800 pt-3">
                <span>SÉLECTIONNÉ:</span>
                <span className="text-cyan-400 font-mono italic">{[...hLines, ...vLines].length} lames</span>
              </div>
              <button
                onClick={() => { setHLines([]); setVLines([]); }}
                className="w-full py-2 text-[10px] font-bold uppercase tracking-wider text-red-400/60 hover:text-red-400 transition-colors"
              >
                Réinitialiser la grille
              </button>
            </div>
          </section>
        </aside>
      </main>

      <style jsx global>{`
        .custom-scrollbar::-webkit-scrollbar { width: 4px; }
        .custom-scrollbar::-webkit-scrollbar-track { background: transparent; }
        .custom-scrollbar::-webkit-scrollbar-thumb { background: #334155; border-radius: 10px; }
        .custom-scrollbar::-webkit-scrollbar-thumb:hover { background: #475569; }
      `}</style>
    </div>
  );
}
