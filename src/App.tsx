/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef, useMemo } from 'react';
import { 
  Plus, 
  Save, 
  FolderOpen, 
  Download, 
  Copy, 
  Trash2, 
  Moon, 
  Sun, 
  Eye, 
  EyeOff, 
  FileText,
  Check,
  DownloadCloud
} from 'lucide-react';
import { create, all } from 'mathjs';
import { motion, AnimatePresence } from 'motion/react';

// Initialize mathjs with custom config
const math = create(all);

interface FileData {
  id: string;
  name: string;
  content: string;
  lastModified: number;
}

interface LineResult {
  value: number | null;
  display: string;
  isHeader: boolean;
  isExcluded: boolean;
}

export default function App() {
  // State
  const [content, setContent] = useState('');
  const [fileName, setFileName] = useState('ملف جديد');
  const [files, setFiles] = useState<FileData[]>([]);
  const [currentFileId, setCurrentFileId] = useState<string | null>(null);
  const [isDarkMode, setIsDarkMode] = useState(true);
  const [excludedLines, setExcludedLines] = useState<Set<number>>(new Set());
  const [showSavedToast, setShowSavedToast] = useState(false);
  const [selectionSum, setSelectionSum] = useState<number | null>(null);
  const [isPWAInstallable, setIsPWAInstallable] = useState(false);
  const [deferredPrompt, setDeferredPrompt] = useState<any>(null);

  // Refs
  const textAreaRef = useRef<HTMLTextAreaElement>(null);
  const resultsRef = useRef<HTMLDivElement>(null);
  const lineNumbersRef = useRef<HTMLDivElement>(null);

  // Theme support
  useEffect(() => {
    if (isDarkMode) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  }, [isDarkMode]);

  // Load files from localStorage
  useEffect(() => {
    const savedFiles = localStorage.getItem('calcnote_files');
    if (savedFiles) {
      const parsed = JSON.parse(savedFiles);
      setFiles(parsed);
      if (parsed.length > 0) {
        setFileName(parsed[0].name);
        setContent(parsed[0].content);
        setCurrentFileId(parsed[0].id);
      }
    }
  }, []);

  // Auto-save every 30 seconds
  useEffect(() => {
    const timer = setInterval(() => {
      saveFile();
    }, 30000);
    return () => clearInterval(timer);
  }, [content, fileName, currentFileId]);

  // PWA Install Prompt
  useEffect(() => {
    const handler = (e: any) => {
      e.preventDefault();
      setDeferredPrompt(e);
      setIsPWAInstallable(true);
    };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  // Keyboard Shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey) {
        switch (e.key.toLowerCase()) {
          case 's':
            e.preventDefault();
            saveFile();
            break;
          case 'n':
            e.preventDefault();
            newFile();
            break;
          case 'd':
            if (textAreaRef.current) {
              e.preventDefault();
              duplicateLine();
            }
            break;
          case 'l':
            if (textAreaRef.current) {
              e.preventDefault();
              clearLine();
            }
            break;
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [content, fileName, currentFileId]);

  // Sync scrolling
  const handleScroll = (e: React.UIEvent<HTMLTextAreaElement>) => {
    const scrollTop = e.currentTarget.scrollTop;
    if (resultsRef.current) resultsRef.current.scrollTop = scrollTop;
    if (lineNumbersRef.current) lineNumbersRef.current.scrollTop = scrollTop;
  };

  // Calculation Logic
  const results = useMemo(() => {
    const lines = content.split('\n');
    const computedResults: LineResult[] = [];
    const scope: Record<string, number> = {};
    const lineValues: (number | null)[] = [];

    lines.forEach((line, index) => {
      let trimmed = line.trim();
      let isHeader = false;
      let display = '-';
      let value: number | null = null;

      try {
        // 1. Check for Header (e.g., === Title ===)
        if (trimmed.startsWith('==') || trimmed.length === 0) {
          isHeader = true;
          display = '';
        } 
        
        // 2. Variable Assignment (e.g., x = 10 + 5)
        else if (trimmed.includes('=') && !trimmed.startsWith('==')) {
          const [varName, expr] = trimmed.split('=').map(s => s.trim());
          if (varName && expr) {
            // Clean internal text for expressions
            const cleanExpr = expr.replace(/[^\d. +\-*/()%$]/g, '').replace(/\b\d+%\b/g, (m) => `(${m.replace('%', '')}/100)`);
            const evaluated = math.evaluate(cleanExpr, scope);
            if (typeof evaluated === 'number') {
              scope[varName] = evaluated;
              value = evaluated;
              display = formatNumber(evaluated);
            }
          }
        } 
        
        // 3. Summation words (Total, المجموع)
        else if (/\b(total|المجموع|الإجمالي)\b/i.test(trimmed)) {
          const sum = lineValues.reduce((acc: number, curr, idx) => {
            if (curr !== null && !excludedLines.has(idx)) return acc + curr;
            return acc;
          }, 0);
          value = sum;
          display = formatNumber(sum);
        }

        // 4. Expression Parsing
        else {
          // Replace line references like $1, $2
          let processedLine = trimmed.replace(/\$(\d+)/g, (_, num) => {
            const refIdx = parseInt(num) - 1;
            return lineValues[refIdx]?.toString() || '0';
          });

          // Handle percentages in subtraction/addition (e.g., 1000 - 20%)
          // Rough regex: match NUMBER [+-] NUMBER %
          processedLine = processedLine.replace(/(\d+(?:\.\d+)?)\s*([+\-])\s*(\d+(?:\.\d+)?)%/g, '($1 * (1 $2 ($3/100)))');
          
          // Simple percent elsewhere
          processedLine = processedLine.replace(/(\d+(?:\.\d+)?)%/g, '($1/100)');

          // Extract digits and operators only, but keep words if they are variables
          const tokens = processedLine.split(/([\+\-\*\/\(\)])/);
          const sanitizedTokens = tokens.map(token => {
            const t = token.trim();
            if (!t) return '';
            if (scope[t] !== undefined) return t; // It's a variable
            if (/^[$]/.test(t)) return '0'; // Broken ref
            // Clean non-math chars from non-variable tokens
            return t.replace(/[^\d.e+\-*/()]/gi, '');
          });

          const expression = sanitizedTokens.join(' ').trim();
          
          if (expression) {
            const evaluated = math.evaluate(expression, scope);
            if (typeof evaluated === 'number') {
              value = evaluated;
              display = formatNumber(evaluated);
            }
          }
        }
      } catch (e) {
        // Quiet fail for text lines
        display = '-';
      }

      lineValues.push(isHeader ? null : value);
      computedResults.push({
        value,
        display,
        isHeader,
        isExcluded: excludedLines.has(index)
      });
    });

    return computedResults;
  }, [content, excludedLines]);

  // Selection Sum Logic
  const handleSelection = () => {
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || !textAreaRef.current) {
      setSelectionSum(null);
      return;
    }

    // This is a naive way to get line indices from selection
    // In a real app we might use a more robust range-to-line mapping
    const start = textAreaRef.current.selectionStart;
    const end = textAreaRef.current.selectionEnd;
    
    if (start === end) {
      setSelectionSum(null);
      return;
    }

    const linesBefore = content.substring(0, start).split('\n').length - 1;
    const linesEngulfed = content.substring(start, end).split('\n').length;
    const endLine = linesBefore + linesEngulfed - 1;

    let sum = 0;
    for (let i = linesBefore; i <= endLine; i++) {
        const val = results[i]?.value;
        if (val !== null && !results[i]?.isHeader && !excludedLines.has(i)) {
          sum += val;
        }
    }
    setSelectionSum(sum);
  };

  // Helper Functions
  function formatNumber(num: number): string {
    return new Intl.NumberFormat('en-US', {
      maximumFractionDigits: 2,
      minimumFractionDigits: 0
    }).format(num);
  }

  const saveFile = () => {
    const updatedFiles = [...files];
    const fileId = currentFileId || Math.random().toString(36).substr(2, 9);
    const existingIdx = updatedFiles.findIndex(f => f.id === fileId);

    const newFileData: FileData = {
      id: fileId,
      name: fileName,
      content: content,
      lastModified: Date.now()
    };

    if (existingIdx >= 0) {
      updatedFiles[existingIdx] = newFileData;
    } else {
      updatedFiles.unshift(newFileData);
    }

    setFiles(updatedFiles);
    setCurrentFileId(fileId);
    localStorage.setItem('calcnote_files', JSON.stringify(updatedFiles));
    setShowSavedToast(true);
    setTimeout(() => setShowSavedToast(false), 2000);
  };

  const newFile = () => {
    setFileName('ملف جديد');
    setContent('');
    setCurrentFileId(null);
    setExcludedLines(new Set());
  };

  const openFile = (file: FileData) => {
    setFileName(file.name);
    setContent(file.content);
    setCurrentFileId(file.id);
    setExcludedLines(new Set());
  };

  const deleteFile = (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    if (confirm('هل أنت متأكد من حذف هذا الملف؟')) {
      const updated = files.filter(f => f.id !== id);
      setFiles(updated);
      localStorage.setItem('calcnote_files', JSON.stringify(updated));
      if (currentFileId === id) newFile();
    }
  };

  const exportTxt = () => {
    const blob = new Blob([content], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${fileName}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const copyAllResults = () => {
    const text = results.map(r => r.display).join('\n');
    navigator.clipboard.writeText(text);
  };

  const duplicateLine = () => {
    if (!textAreaRef.current) return;
    const pos = textAreaRef.current.selectionStart;
    const lines = content.split('\n');
    let currentLineIdx = content.substring(0, pos).split('\n').length - 1;
    const lineToCopy = lines[currentLineIdx];
    lines.splice(currentLineIdx + 1, 0, lineToCopy);
    setContent(lines.join('\n'));
  };

  const clearLine = () => {
    if (!textAreaRef.current) return;
    const pos = textAreaRef.current.selectionStart;
    const lines = content.split('\n');
    let currentLineIdx = content.substring(0, pos).split('\n').length - 1;
    lines[currentLineIdx] = '';
    setContent(lines.join('\n'));
  };

  const toggleExcludeLine = (idx: number) => {
    const newExcluded = new Set(excludedLines);
    if (newExcluded.has(idx)) {
      newExcluded.delete(idx);
    } else {
      newExcluded.add(idx);
    }
    setExcludedLines(newExcluded);
  };

  const installPWA = () => {
    if (deferredPrompt) {
      deferredPrompt.prompt();
      deferredPrompt.userChoice.then((choiceResult: any) => {
        if (choiceResult.outcome === 'accepted') {
          setIsPWAInstallable(false);
        }
        setDeferredPrompt(null);
      });
    }
  };

  // Summaries
  const totals = useMemo(() => {
    let positive = 0;
    let negative = 0;
    let count = 0;

    results.forEach((r, idx) => {
      if (r.value !== null && !r.isHeader && !excludedLines.has(idx)) {
        if (r.value > 0) positive += r.value;
        else negative += r.value;
        count++;
      }
    });

    return { positive, negative, total: positive + negative, count };
  }, [results, excludedLines]);

  return (
    <div className="flex flex-col h-screen text-sm select-none transition-colors duration-300">
      
      {/* Top Toolbar */}
      <header className="h-16 border-b border-[--border-color] bg-[--bg-secondary] flex items-center justify-between px-6 z-30 shadow-sm">
        <div className="flex items-center gap-4">
          <div className="flex items-center gap-2 px-2 py-1 bg-blue-500/10 rounded-lg">
            <FileText className="w-5 h-5 text-blue-500" />
            <input 
              value={fileName}
              onChange={(e) => setFileName(e.target.value)}
              className="bg-transparent border-none focus:ring-0 font-bold text-lg py-0 px-1 w-40 md:w-64 rounded transition-all outline-none"
              placeholder="اسم الملف..."
              aria-label="اسم الملف"
            />
          </div>

          <div className="h-8 w-px bg-[--border-color] hidden md:block"></div>

          {/* Combined File Menu Dropdown */}
          <div className="relative group">
            <button 
              className="flex items-center gap-2 px-3 py-2 rounded-md hover:bg-black/5 dark:hover:bg-white/5 transition-colors font-medium focus:outline-none focus:ring-2 focus:ring-blue-500/20"
              aria-haspopup="true"
            >
              <span>ملف</span>
              <Plus className="w-4 h-4 group-hover:rotate-45 transition-transform" />
            </button>
            <div className="absolute left-0 top-full mt-1 w-48 bg-[--bg-primary] border border-[--border-color] shadow-2xl rounded-xl opacity-0 scale-95 pointer-events-none group-hover:opacity-100 group-hover:scale-100 group-hover:pointer-events-auto transition-all z-50 p-1">
              <button onClick={newFile} className="w-full flex items-center gap-3 px-3 py-2 rounded-lg hover:bg-blue-500/10 hover:text-blue-500 transition-colors">
                <Plus className="w-4 h-4" /> <span>ملف جديد</span>
              </button>
              <button onClick={saveFile} className="w-full flex items-center gap-3 px-3 py-2 rounded-lg hover:bg-emerald-500/10 hover:text-emerald-500 transition-colors">
                <Save className="w-4 h-4" /> <span>حفظ (Ctrl+S)</span>
              </button>
              <button onClick={exportTxt} className="w-full flex items-center gap-3 px-3 py-2 rounded-lg hover:bg-amber-500/10 hover:text-amber-500 transition-colors">
                <Download className="w-4 h-4" /> <span>تصدير .txt</span>
              </button>
            </div>
          </div>

          {/* Recent Files Dropdown */}
          <div className="relative group">
            <button className="flex items-center gap-2 px-3 py-2 rounded-md hover:bg-black/5 dark:hover:bg-white/5 transition-colors font-medium focus:outline-none">
              <span>الأخيرة</span>
              <FolderOpen className="w-4 h-4" />
            </button>
            <div className="absolute left-0 top-full mt-1 w-72 bg-[--bg-primary] border border-[--border-color] shadow-2xl rounded-xl opacity-0 scale-95 pointer-events-none group-hover:opacity-100 group-hover:scale-100 group-hover:pointer-events-auto transition-all z-50 overflow-hidden">
              <div className="p-2 border-b border-[--border-color] bg-gray-50/50 dark:bg-white/5 text-[10px] font-bold uppercase tracking-wider opacity-50">الملفات المحفوظة</div>
              <div className="max-h-80 overflow-y-auto custom-scrollbar">
                {files.length === 0 ? (
                  <div className="p-8 text-center text-gray-500 flex flex-col items-center gap-2">
                    <FolderOpen className="w-8 h-8 opacity-20" />
                    <span>لا توجد ملفات</span>
                  </div>
                ) : (
                  files.map(f => (
                    <div 
                      key={f.id} 
                      onClick={() => openFile(f)}
                      className={`p-3 flex items-center justify-between cursor-pointer hover:bg-blue-500/5 border-b border-[--border-color] last:border-0 group/item ${currentFileId === f.id ? 'bg-blue-500/10' : ''}`}
                    >
                      <div className="flex flex-col overflow-hidden">
                        <span className="truncate font-semibold text-sm">{f.name}</span>
                        <span className="text-[10px] opacity-40">{new Date(f.lastModified).toLocaleDateString('ar-EG')}</span>
                      </div>
                      <button onClick={(e) => deleteFile(e, f.id)} className="p-2 opacity-0 group-hover/item:opacity-100 hover:text-red-500 transition-all rounded-md hover:bg-red-500/10">
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <button 
            onClick={copyAllResults} 
            title="نسخ الكل" 
            className="hidden sm:flex items-center gap-2 px-3 py-2 rounded-lg hover:bg-black/5 dark:hover:bg-white/5 transition-all text-gray-500 hover:text-[--text-primary]"
          >
            <Copy className="w-4 h-4" />
            <span className="text-xs font-semibold">نسخ النتائج</span>
          </button>

          <div className="h-8 w-px bg-[--border-color]"></div>

          {isPWAInstallable && (
            <button 
              onClick={installPWA} 
              className="flex items-center gap-2 px-4 py-2 bg-blue-600 text-white rounded-xl hover:bg-blue-700 shadow-lg shadow-blue-500/20 active:scale-95 transition-all"
            >
              <DownloadCloud className="w-4 h-4" />
              <span className="text-xs font-bold leading-none">تثبيت التطبيق</span>
            </button>
          )}

          <button 
            onClick={() => setIsDarkMode(!isDarkMode)}
            aria-label="تبديل وضع الإضاءة"
            className="relative w-12 h-12 flex items-center justify-center rounded-xl overflow-hidden hover:bg-black/5 dark:hover:bg-white/5 transition-all group"
          >
            <div className={`absolute transition-all duration-500 ${isDarkMode ? 'translate-y-0 opacity-100' : 'translate-y-10 opacity-0'}`}>
              <Sun className="w-5 h-5 text-amber-400 group-hover:rotate-45 transition-transform" />
            </div>
            <div className={`absolute transition-all duration-500 ${!isDarkMode ? 'translate-y-0 opacity-100' : '-translate-y-10 opacity-0'}`}>
              <Moon className="w-5 h-5 text-indigo-600 group-hover:-rotate-12 transition-transform" />
            </div>
          </button>
        </div>
      </header>

      {/* Main Content Area */}
      <main className="flex-1 flex overflow-hidden relative" dir="ltr">
        
        {/* Line Numbers Sidebar */}
        <div 
          ref={lineNumbersRef}
          className="w-12 bg-[--bg-secondary] border-r border-[--border-color] flex flex-col items-center pt-4 overflow-hidden select-none pointer-events-none"
        >
          {content.split('\n').map((_, i) => (
            <div key={i} className="editor-line text-[10px] opacity-30 font-mono flex items-center justify-center">
              {i + 1}
            </div>
          ))}
        </div>

        {/* Editor (Textarea) */}
        <div className="w-[60%] relative flex bg-[--bg-primary]">
          <textarea
            ref={textAreaRef}
            value={content}
            onChange={(e) => setContent(e.target.value)}
            onScroll={handleScroll}
            onSelect={handleSelection}
            onMouseUp={handleSelection}
            dir="auto"
            className="flex-1 resize-none p-4 font-sans text-lg bg-transparent border-none custom-scrollbar overflow-y-auto leading-8 text-left"
            placeholder="Write here... (e.g., Rent 5000)"
            spellCheck={false}
          />
        </div>

        {/* Separator */}
        <div className="w-px bg-[--border-color] h-full shadow-lg z-10"></div>

        {/* Results Panel */}
        <div 
          ref={resultsRef}
          className="w-[40%] results-panel p-4 font-mono overflow-y-auto custom-scrollbar select-text"
        >
          {results.map((res, i) => (
            <div key={i} className="result-line flex items-center justify-start px-2 group">
              <AnimatePresence>
                {!res.isHeader && res.display !== '-' && (
                  <motion.div 
                    initial={{ opacity: 0, x: -10 }}
                    animate={{ opacity: 1, x: 0 }}
                    className="flex items-center gap-2"
                  >
                    <span className={`text-lg font-bold ${
                      res.isExcluded 
                        ? 'text-slate-400 opacity-60 line-through' 
                        : (res.value !== null && res.value < 0 ? 'text-red-500' : 'text-white')
                    }`}>
                      {res.display}
                    </span>

                    <div className="opacity-0 group-hover:opacity-100 transition-opacity flex items-center gap-1">
                      <button 
                        onClick={() => toggleExcludeLine(i)} 
                        title={res.isExcluded ? "تضمين في المجموع" : "استثناء من المجموع"}
                        className="p-1 rounded hover:bg-black/10 dark:hover:bg-white/10"
                      >
                        {res.isExcluded ? <EyeOff className="w-3.5 h-3.5 text-gray-500" /> : <Eye className="w-3.5 h-3.5" />}
                      </button>
                      <button 
                        onClick={() => navigator.clipboard.writeText(res.display.replace(/,/g, ''))}
                        title="نسخ النتيجة"
                        className="p-1 rounded hover:bg-black/10 dark:hover:bg-white/10"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </motion.div>
                )}
                {res.display === '-' && <span className="opacity-20 text-slate-500">—</span>}
              </AnimatePresence>
            </div>
          ))}
        </div>
      </main>

      {/* Summary Toolbar */}
      <footer className="h-12 border-t border-[--border-color] bg-[--bg-secondary] flex items-center justify-between px-6 z-20 text-xs font-semibold overflow-hidden">
        <div className="flex items-center gap-6">
          <div className="flex items-center gap-2">
            <span className="opacity-50">إجمالي الموجب:</span>
            <span className="text-emerald-500 font-bold">{formatNumber(totals.positive)}</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="opacity-50">إجمالي السالب:</span>
            <span className="text-red-500 font-bold">{formatNumber(totals.negative)}</span>
          </div>
          <div className="h-4 w-px bg-[--border-color]"></div>
          <div className="flex items-center gap-2">
            <span className="opacity-50">الصافي:</span>
            <span className={`text-sm font-bold ${totals.total >= 0 ? 'text-emerald-500' : 'text-red-500'}`}>
              {formatNumber(totals.total)}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-6">
          {selectionSum !== null && (
            <motion.div 
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              className="flex items-center gap-2 py-1 px-3 bg-blue-500/10 rounded-full border border-blue-500/20"
            >
              <span className="text-blue-500">مجموع المحدد:</span>
              <span className="text-blue-500 font-bold">{formatNumber(selectionSum)}</span>
            </motion.div>
          )}
          <div className="opacity-50">
            الأسطر: {totals.count}
          </div>
        </div>
      </footer>

      {/* Toast Notification */}
      <AnimatePresence>
        {showSavedToast && (
          <motion.div 
            initial={{ opacity: 0, y: 50 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 50 }}
            className="fixed bottom-16 left-1/2 -translate-x-1/2 bg-emerald-600 text-white px-4 py-2 rounded-lg shadow-lg flex items-center gap-2 z-50 text-sm"
          >
            <Check className="w-4 h-4" />
            <span>تم الحفظ بنجاح</span>
          </motion.div>
        )}
      </AnimatePresence>

      <style>{`
        ::-webkit-scrollbar { width: 8px; }
        ::-webkit-scrollbar-track { background: transparent; }
        ::-webkit-scrollbar-thumb { background: #444; border-radius: 4px; }
        .dark ::-webkit-scrollbar-thumb { background: #333; }
        
        /* Typography refinements */
        textarea {
            caret-color: #3b82f6;
            tab-size: 4;
        }
      `}</style>
    </div>
  );
}
