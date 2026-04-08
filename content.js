const { jspdf } = window.jspdf

const extractPdf = () => {
    const canvases = document.querySelectorAll('canvas');

    if (canvases.length === 0){
        alert("No se encontraron páginas en este sitio.");
        return;
    }

    const pdf = new jspdf('pdf', 'mm', 'a4');
    const pdfWidth = pdf.internal.pageSize.getWidth();

    canvases.forEach((canvas, index) => {
        if (index>0){
            pdf.addPage();
        }

        const imgData = canvas.toDataURL('image/jpeg', 0.9);
        const pdfHeight = (canvas.height * pdfWidth) / canvas.width;
        pdf.addImage(imgData, 'JPEG', 0, 0, pdfWidth, pdfHeight);
    } );

    pdf.save('documento-extraido.pdf');
}

extractPdf();

