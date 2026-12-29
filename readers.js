// readers.js - turn an uploaded document into plain text, entirely in the browser.

function readTextFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => resolve(e.target.result);
    reader.onerror = (e) => reject(new Error('Failed to read text file'));
    reader.readAsText(file);
  });
}

async function readPDFFile(file) {
  // Load PDF.js library if not already loaded
  if (typeof pdfjsLib === 'undefined') {
    await loadScript('https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js');
    pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
  }
  
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = async (e) => {
      try {
        const typedArray = new Uint8Array(e.target.result);
        const pdf = await pdfjsLib.getDocument(typedArray).promise;
        let fullText = '';
        
        for (let i = 1; i <= pdf.numPages; i++) {
          const page = await pdf.getPage(i);
          const textContent = await page.getTextContent();
          const pageText = textContent.items.map(item => item.str).join(' ');
          fullText += pageText + '\n\n';
        }
        
        resolve(fullText);
      } catch (error) {
        reject(new Error('Failed to parse PDF: ' + error.message));
      }
    };
    reader.onerror = () => reject(new Error('Failed to read PDF file'));
    reader.readAsArrayBuffer(file);
  });
}

async function readDocxFile(file) {
  // Load mammoth.js library if not already loaded
  if (typeof mammoth === 'undefined') {
    await loadScript('https://cdnjs.cloudflare.com/ajax/libs/mammoth/1.6.0/mammoth.browser.min.js');
  }
  
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = async (e) => {
      try {
        const arrayBuffer = e.target.result;
        const result = await mammoth.extractRawText({ arrayBuffer: arrayBuffer });
        resolve(result.value);
      } catch (error) {
        reject(new Error('Failed to parse DOCX: ' + error.message));
      }
    };
    reader.onerror = () => reject(new Error('Failed to read DOCX file'));
    reader.readAsArrayBuffer(file);
  });
}

async function readEpubFile(file) {
  // Load JSZip and basic EPUB parsing
  if (typeof JSZip === 'undefined') {
    await loadScript('https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js');
  }
  
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = async (e) => {
      try {
        const zip = await JSZip.loadAsync(e.target.result);
        let fullText = '';
        
        // Find all HTML/XHTML files in the EPUB
        const htmlFiles = Object.keys(zip.files).filter(filename => 
          filename.match(/\.(html|xhtml|htm)$/i) && !filename.startsWith('__MACOSX')
        );
        
        // Extract text from each HTML file
        for (const filename of htmlFiles) {
          const content = await zip.files[filename].async('string');
          // Remove HTML tags and extract text
          const tempDiv = document.createElement('div');
          tempDiv.innerHTML = content;
          fullText += tempDiv.textContent + '\n\n';
        }
        
        resolve(fullText);
      } catch (error) {
        reject(new Error('Failed to parse EPUB: ' + error.message));
      }
    };
    reader.onerror = () => reject(new Error('Failed to read EPUB file'));
    reader.readAsArrayBuffer(file);
  });
}

async function readRTFFile(file) {
  // RTF to HTML conversion
  if (typeof RTFJS === 'undefined') {
    await loadScript('https://cdn.jsdelivr.net/npm/rtf.js@3.0.8/rtf.min.js');
  }
  
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = async (e) => {
      try {
        const arrayBuffer = e.target.result;
        const doc = new RTFJS.Document(arrayBuffer);
        const htmlElements = await doc.render();
        
        // Extract text from rendered HTML elements
        let fullText = '';
        htmlElements.forEach(element => {
          if (element && element.textContent) {
            fullText += element.textContent + '\n';
          }
        });
        
        resolve(fullText);
      } catch (error) {
        reject(new Error('Failed to parse RTF: ' + error.message));
      }
    };
    reader.onerror = () => reject(new Error('Failed to read RTF file'));
    reader.readAsArrayBuffer(file);
  });
}

async function readODTFile(file) {
  // ODT files are ZIP archives containing XML
  if (typeof JSZip === 'undefined') {
    await loadScript('https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js');
  }
  
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = async (e) => {
      try {
        const zip = await JSZip.loadAsync(e.target.result);
        
        if (!zip.files['content.xml']) {
          reject(new Error('Invalid ODT file: content.xml not found'));
          return;
        }
        
        const contentXml = await zip.files['content.xml'].async('string');
        const parser = new DOMParser();
        const xmlDoc = parser.parseFromString(contentXml, 'text/xml');
        
        // Extract text from paragraphs
        const paragraphs = xmlDoc.getElementsByTagName('text:p');
        let fullText = '';
        for (let i = 0; i < paragraphs.length; i++) {
          fullText += paragraphs[i].textContent + '\n';
        }
        
        resolve(fullText);
      } catch (error) {
        reject(new Error('Failed to parse ODT: ' + error.message));
      }
    };
    reader.onerror = () => reject(new Error('Failed to read ODT file'));
    reader.readAsArrayBuffer(file);
  });
}

async function readHTMLFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const htmlContent = e.target.result;
        const tempDiv = document.createElement('div');
        tempDiv.innerHTML = htmlContent;
        
        // Remove script and style tags
        const scripts = tempDiv.getElementsByTagName('script');
        const styles = tempDiv.getElementsByTagName('style');
        
        while (scripts.length > 0) {
          scripts[0].parentNode.removeChild(scripts[0]);
        }
        while (styles.length > 0) {
          styles[0].parentNode.removeChild(styles[0]);
        }
        
        resolve(tempDiv.textContent);
      } catch (error) {
        reject(new Error('Failed to parse HTML: ' + error.message));
      }
    };
    reader.onerror = () => reject(new Error('Failed to read HTML file'));
    reader.readAsText(file);
  });
}

async function readMarkdownFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        // For a speed reader, we can just read markdown as plain text
        // Alternatively, we could strip markdown syntax
        const text = e.target.result;
        
        // Optional: Remove markdown formatting for cleaner reading
        let cleanText = text
          // Remove headers (#, ##, etc.)
          .replace(/^#{1,6}\s+/gm, '')
          // Remove bold/italic (**text**, *text*, __text__, _text_)
          .replace(/(\*\*|__)(.*?)\1/g, '$2')
          .replace(/(\*|_)(.*?)\1/g, '$2')
          // Remove links [text](url) -> text
          .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
          // Remove inline code `code` -> code
          .replace(/`([^`]+)`/g, '$1')
          // Remove code blocks
          .replace(/```[\s\S]*?```/g, '')
          // Remove horizontal rules
          .replace(/^[-*_]{3,}$/gm, '');
        
        resolve(cleanText);
      } catch (error) {
        reject(new Error('Failed to parse Markdown: ' + error.message));
      }
    };
    reader.onerror = () => reject(new Error('Failed to read Markdown file'));
    reader.readAsText(file);
  });
}

function loadScript(url) {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = url;
    script.onload = resolve;
    script.onerror = () => reject(new Error(`Failed to load script: ${url}`));
    document.head.appendChild(script);
  });
}
