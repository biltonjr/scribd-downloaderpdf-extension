document.getElementById('downloadBtn').addEventListener('click', async () => {
    let [tab] = await chrome.tabs.query({active: true, currentWind: true});

    chrome.scripting.executeScript({
        target: {tabId : tab.id},
        files: []
    })
})