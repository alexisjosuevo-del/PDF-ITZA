const pdfjsLib = window['pdfjs-dist/build/pdf'];
pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';

// DOM Elements
const dropZone = document.getElementById('drop-zone');
const fileInput = document.getElementById('file-input');
const processingSection = document.getElementById('processing-section');
const resultSection = document.getElementById('result-section');
const progressBar = document.getElementById('progress-bar');
const progressPercentage = document.getElementById('progress-percentage');
const statusText = document.getElementById('status-text');
const fileNameDisplay = document.getElementById('file-name');
const pageCountDisplay = document.getElementById('page-count');
const previewTableBody = document.querySelector('#preview-table tbody');
const downloadBtn = document.getElementById('download-btn');
const resetBtn = document.getElementById('reset-btn');
const debugLog = document.getElementById('debug-log');

let extractedData = [];
let currentFileName = '';

function log(msg, isError = false) {
    console.log(msg);
    const div = document.createElement('div');
    if (isError) div.className = 'error';
    div.textContent = `[${new Date().toLocaleTimeString()}] ${msg}`;
    debugLog.appendChild(div);
    debugLog.scrollTop = debugLog.scrollHeight;
}

// Event Listeners
dropZone.addEventListener('click', () => fileInput.click());
dropZone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropZone.classList.add('dragover');
});
dropZone.addEventListener('dragleave', () => dropZone.classList.remove('dragover'));
dropZone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropZone.classList.remove('dragover');
    const file = e.dataTransfer.files[0];
    if (file && file.type === 'application/pdf') {
        processPDF(file);
    } else {
        alert('Por favor, sube un archivo PDF válido.');
    }
});

fileInput.addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (file) processPDF(file);
});

resetBtn.addEventListener('click', () => {
    location.reload();
});

downloadBtn.addEventListener('click', exportToExcel);

async function processPDF(file) {
    currentFileName = file.name;
    fileNameDisplay.textContent = currentFileName;
    dropZone.parentElement.classList.add('hidden');
    processingSection.classList.remove('hidden');
    debugLog.innerHTML = '';
    
    extractedData = [];
    log(`Iniciando procesamiento de: ${file.name}`);
    
    try {
        const arrayBuffer = await file.arrayBuffer();
        const pdf = await pdfjsLib.getDocument(arrayBuffer).promise;
        const totalPages = pdf.numPages;
        pageCountDisplay.textContent = `${totalPages} páginas`;
        log(`PDF cargado. Total páginas: ${totalPages}`);

        for (let i = 1; i <= totalPages; i++) {
            statusText.textContent = `Analizando página ${i} de ${totalPages}...`;
            const progress = Math.round((i / totalPages) * 100);
            updateProgress(progress);

            const page = await pdf.getPage(i);
            const textContent = await page.getTextContent();
            
            const pageStrings = textContent.items.map(item => item.str.trim()).filter(s => s !== '');
            const parsedRows = parsePageText(pageStrings, i);
            extractedData.push(...parsedRows);
            
            if (parsedRows.length > 0) {
                log(`Página ${i}: Encontradas ${parsedRows.length} filas.`);
            }
        }

        if (extractedData.length === 0) {
            log('AVISO: No se encontraron filas de datos. Revisa el formato del PDF.', true);
        } else {
            log(`Procesamiento finalizado. Total filas: ${extractedData.length}`);
        }
        
        showResults();
    } catch (error) {
        log(`ERROR: ${error.message}`, true);
        console.error('Error processing PDF:', error);
        statusText.textContent = 'Error al procesar el archivo.';
        alert('Hubo un error al leer el PDF. Asegúrate de que no esté protegido.');
    }
}

function updateProgress(percentage) {
    progressBar.style.width = `${percentage}%`;
    progressPercentage.textContent = `${percentage}%`;
}

/**
 * Robust parser for the "Valuación Inventario" format.
 */
function parsePageText(strings, pageNum) {
    const rows = [];
    let i = 0;
    
    while (i < strings.length) {
        // A record usually starts with a warehouse code pattern
        // We look for strings like "MZ01-CAD" or "3PL-TRANS"
        if (isWarehouseCode(strings[i])) {
            let record = {
                codAlmacen: strings[i++],
                nombreAlmacen: '',
                producto: '',
                clave: '',
                descripcion: '',
                lote: '',
                fechaCaducidad: '',
                cantidad: '',
                pagina: pageNum
            };

            // 1. Warehouse Name (capture everything until product code)
            let nameParts = [];
            while (i < strings.length && !isProductCode(strings[i]) && !isWarehouseCode(strings[i])) {
                nameParts.push(strings[i++]);
            }
            record.nombreAlmacen = nameParts.join(' ');

            // 2. Product Code (usually follows name)
            if (i < strings.length && isProductCode(strings[i])) {
                record.producto = strings[i++];
            }

            // 3. Clave (optional, can be FCB or 010.000.XXX)
            if (i < strings.length && isClave(strings[i])) {
                record.clave = strings[i++];
            }

            // 4. Find the Date (the anchor of the record)
            let dateIndex = -1;
            for (let lookAhead = i; lookAhead < i + 20 && lookAhead < strings.length; lookAhead++) {
                if (isDate(strings[lookAhead])) {
                    dateIndex = lookAhead;
                    break;
                }
            }

            if (dateIndex !== -1) {
                // Everything between current i and dateIndex-1 is Description
                // The last part before date is usually the Lote
                record.lote = strings[dateIndex - 1];
                
                let descParts = [];
                for (let k = i; k < dateIndex - 1; k++) {
                    descParts.push(strings[k]);
                }
                record.descripcion = descParts.join(' ');
                
                record.fechaCaducidad = strings[dateIndex];
                
                // Amount is usually right after date
                if (dateIndex + 1 < strings.length && isAmount(strings[dateIndex + 1])) {
                    record.cantidad = strings[dateIndex + 1];
                    i = dateIndex + 2;
                } else {
                    i = dateIndex + 1;
                }
                
                if (record.codAlmacen && record.producto) {
                    rows.push(record);
                }
            } else {
                // If no date found, this might not be a valid row start or it's malformed
                // Keep searching from next index
                // i++;
            }
        } else {
            i++;
        }
        
        if (i > 50000) break; // Infinite loop protection
    }
    
    return rows;
}

function isWarehouseCode(s) {
    if (!s || typeof s !== 'string') return false;
    // MZ01-CAD, 3PL-TRANS, PL04-RET, etc.
    return /^[A-Z0-9]+-[A-Z0-9]+$/.test(s) || s === 'TRANSITO';
}

function isProductCode(s) {
    if (!s) return false;
    // 13 digits or 13 digits followed by -HG, -BA, etc.
    return /^\d{10,}/.test(s) || /^\d+-[A-Z0-9]+$/.test(s);
}

function isClave(s) {
    if (!s) return false;
    // 010.000.3515.00 or FCB
    return /^(\d{3}\.){2,}\d{2,}/.test(s) || s === 'FCB';
}

function isDate(s) {
    if (!s) return false;
    return /^\d{1,2}\/\d{1,2}\/\d{4}$/.test(s);
}

function isAmount(s) {
    if (!s) return false;
    // Matches 0.00, 2,068.00, etc.
    const clean = s.replace(/,/g, '');
    return !isNaN(clean) && clean !== '' && !isDate(s);
}

function showResults() {
    processingSection.classList.add('hidden');
    resultSection.classList.remove('hidden');
    
    previewTableBody.innerHTML = '';
    
    const previewRows = extractedData.slice(0, 50);
    previewRows.forEach(row => {
        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td>${row.codAlmacen}</td>
            <td>${row.nombreAlmacen}</td>
            <td>${row.producto}</td>
            <td>${row.clave}</td>
            <td>${row.lote}</td>
            <td>${row.fechaCaducidad}</td>
            <td>${row.cantidad}</td>
            <td>${row.pagina}</td>
        `;
        previewTableBody.appendChild(tr);
    });
    
    if (extractedData.length > 50) {
        const tr = document.createElement('tr');
        tr.innerHTML = `<td colspan="8" style="text-align: center; color: var(--text-dim);">... y ${extractedData.length - 50} filas más.</td>`;
        previewTableBody.appendChild(tr);
    }
}

async function exportToExcel() {
    try {
        log('Iniciando exportación premium a Excel...');
        if (!extractedData || extractedData.length === 0) {
            alert('No hay datos para exportar.');
            return;
        }

        if (typeof ExcelJS === 'undefined') {
            alert('Error: La librería ExcelJS no se ha cargado.');
            return;
        }

        const workbook = new ExcelJS.Workbook();
        const worksheet = workbook.addWorksheet('Inventario');

        // Define columns
        worksheet.columns = [
            { header: 'Cod. Almacén', key: 'codAlmacen', width: 15 },
            { header: 'Nombre Almacen', key: 'nombreAlmacen', width: 30 },
            { header: 'Producto', key: 'producto', width: 20 },
            { header: 'Clave', key: 'clave', width: 15 },
            { header: 'Descripción', key: 'descripcion', width: 50 },
            { header: 'Lote', key: 'lote', width: 15 },
            { header: 'Fecha Caducidad', key: 'fechaCaducidad', width: 18 },
            { header: 'Cantidad', key: 'cantidad', width: 12 },
            { header: 'Página PDF', key: 'pagina', width: 10 }
        ];

        // Add rows
        extractedData.forEach(data => {
            worksheet.addRow(data);
        });

        // Format Header Row
        const headerRow = worksheet.getRow(1);
        headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 };
        headerRow.fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: 'FF1E293B' } // Dark blue/slate
        };
        headerRow.alignment = { vertical: 'middle', horizontal: 'center' };

        // Apply borders and alternating colors to all rows
        worksheet.eachRow({ includeEmpty: false }, function(row, rowNumber) {
            row.eachCell({ includeEmpty: false }, function(cell) {
                cell.border = {
                    top: { style: 'thin' },
                    left: { style: 'thin' },
                    bottom: { style: 'thin' },
                    right: { style: 'thin' }
                };
                
                if (rowNumber > 1) {
                    cell.font = { color: { argb: 'FF000000' } }; // Black text
                    if (rowNumber % 2 === 0) {
                        cell.fill = {
                            type: 'pattern',
                            pattern: 'solid',
                            fgColor: { argb: 'FFF1F5F9' } // Very light slate
                        };
                    }
                }
            });
        });

        // Auto-fit columns (basic implementation)
        worksheet.columns.forEach(column => {
            let maxColumnLength = 0;
            column.eachCell({ includeEmpty: true }, (cell) => {
                const columnLength = cell.value ? cell.value.toString().length : 10;
                if (columnLength > maxColumnLength) {
                    maxColumnLength = columnLength;
                }
            });
            column.width = maxColumnLength < 10 ? 10 : (maxColumnLength > 60 ? 60 : maxColumnLength + 2);
        });

        // Generate and save
        const buffer = await workbook.xlsx.writeBuffer();
        const excelFileName = "Inventario_PharmaTycsa_Premium.xlsx";
        saveAs(new Blob([buffer]), excelFileName);
        
        log('Excel Premium generado con éxito.');
    } catch (error) {
        log(`Error exportando: ${error.message}`, true);
        console.error(error);
        alert('Error al generar Excel: ' + error.message);
    }
}
