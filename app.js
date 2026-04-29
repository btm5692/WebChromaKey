// app.js

// === 1. DOM 요소 가져오기 ===
const cameraVideo = document.getElementById('cameraVideo');
const screenVideo = document.getElementById('screenVideo');
const glCanvas = document.getElementById('glCanvas');
const cameraSelect = document.getElementById('cameraSelect');
const startCameraBtn = document.getElementById('startCameraBtn');
const startScreenBtn = document.getElementById('startScreenBtn');
const colorPicker = document.getElementById('colorPicker');
const colorValueText = document.getElementById('colorValue');
const toleranceSlider = document.getElementById('toleranceSlider');
const toleranceValueText = document.getElementById('toleranceValue');
const fullscreenBtn = document.getElementById('fullscreenBtn');

// 상태 변수
let isCameraActive = false;
let isScreenActive = false;
let keyColor = [0.0, 1.0, 0.0]; // 기본 크로마키 색상 (Pure Green #00FF00)
let tolerance = 0.4; // 기본 감도

// === 2. WebRTC 비디오 스트림 처리 ===

// 사용 가능한 카메라 기기 목록을 가져와서 select 태그에 추가
async function getCameras() {
    try {
        // 권한 요청을 한 번 해야 레이블이 제대로 보일 수 있음
        await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        
        const devices = await navigator.mediaDevices.enumerateDevices();
        const videoDevices = devices.filter(device => device.kind === 'videoinput');
        
        cameraSelect.innerHTML = '';
        videoDevices.forEach((device, index) => {
            const option = document.createElement('option');
            option.value = device.deviceId;
            option.text = device.label || `카메라 ${index + 1}`;
            cameraSelect.appendChild(option);
        });
    } catch (error) {
        console.error('카메라 목록을 가져오는데 실패했습니다:', error);
        cameraSelect.innerHTML = '<option value="">카메라 접근 권한 필요</option>';
    }
}

// 선택된 카메라 스트림 시작
async function startCamera() {
    const deviceId = cameraSelect.value;
    if (!deviceId) return;

    try {
        const stream = await navigator.mediaDevices.getUserMedia({
            video: {
                deviceId: { exact: deviceId },
                width: { ideal: 1920 },
                height: { ideal: 1080 }
            },
            audio: false // 현장 음향은 오디오 믹서를 통해 별도로 처리하는 경우가 많으므로 false
        });
        
        cameraVideo.srcObject = stream;
        
        // 비디오가 로드되면 재생
        cameraVideo.onloadedmetadata = () => {
            cameraVideo.play();
            isCameraActive = true;
        };
        startCameraBtn.textContent = '카메라 변경';
    } catch (error) {
        console.error('카메라 스트림을 시작하는데 실패했습니다:', error);
        alert('카메라를 시작할 수 없습니다. 권한을 확인해주세요.');
    }
}

// 화면 공유(PPT) 스트림 시작
async function startScreenShare() {
    try {
        const stream = await navigator.mediaDevices.getDisplayMedia({
            video: {
                width: { ideal: 1920 },
                height: { ideal: 1080 },
                frameRate: { ideal: 60 } // 고해상도, 부드러운 움직임 요청
            },
            audio: false
        });
        
        screenVideo.srcObject = stream;
        
        screenVideo.onloadedmetadata = () => {
            screenVideo.play();
            isScreenActive = true;
        };
        
        // 사용자가 브라우저 UI에서 화면 공유를 중지했을 때 상태 업데이트
        stream.getVideoTracks()[0].onended = () => {
            isScreenActive = false;
        };
        
        startScreenBtn.textContent = 'PPT 화면 재선택';
    } catch (error) {
        console.error('화면 공유를 시작하는데 실패했습니다:', error);
    }
}

// 헥스 컬러코드(#RRGGBB)를 WebGL용 [r, g, b] (0.0~1.0) 배열로 변환
function hexToRgb(hex) {
    const r = parseInt(hex.slice(1, 3), 16) / 255;
    const g = parseInt(hex.slice(3, 5), 16) / 255;
    const b = parseInt(hex.slice(5, 7), 16) / 255;
    return [r, g, b];
}

// === 3. 이벤트 리스너 등록 ===
startCameraBtn.addEventListener('click', startCamera);
startScreenBtn.addEventListener('click', startScreenShare);

// 컬러 피커 변경 이벤트 (실시간 반영)
colorPicker.addEventListener('input', (e) => {
    colorValueText.textContent = e.target.value;
    keyColor = hexToRgb(e.target.value);
});

// 슬라이더 변경 이벤트
toleranceSlider.addEventListener('input', (e) => {
    tolerance = parseFloat(e.target.value);
    toleranceValueText.textContent = tolerance.toFixed(2);
});

// 전체화면 토글 이벤트
fullscreenBtn.addEventListener('click', () => {
    const viewer = document.getElementById('viewerSection');
    if (!document.fullscreenElement) {
        viewer.requestFullscreen().catch(err => {
            alert(`전체화면 모드로 전환할 수 없습니다: ${err.message}`);
        });
    } else {
        document.exitFullscreen();
    }
});

// 페이지 로드 시 카메라 기기 목록 권한 요청 및 리스트 갱신
getCameras();


// === 4. WebGL 크로마키 커스텀 셰이더 및 렌더링 로직 ===

const gl = glCanvas.getContext('webgl');
if (!gl) {
    alert('브라우저가 WebGL을 지원하지 않습니다. 하드웨어 가속이 켜져 있는지 확인해주세요.');
}

// 정점 셰이더(Vertex Shader): 사각형(화면)의 위치를 잡고 텍스처 좌표를 전달
const vertexShaderSource = `
    attribute vec2 a_position;
    attribute vec2 a_texCoord;
    varying vec2 v_texCoord;

    void main() {
        gl_Position = vec4(a_position, 0.0, 1.0);
        // WebGL의 텍스처는 좌측 하단이 (0,0) 기준이므로 Y축을 뒤집어 비디오 방향과 맞춥니다.
        v_texCoord = vec2(a_texCoord.x, 1.0 - a_texCoord.y);
    }
`;

// 프래그먼트 셰이더(Fragment Shader): GPU 상에서 픽셀 단위로 크로마키 합성 수행
const fragmentShaderSource = `
    precision mediump float;

    varying vec2 v_texCoord;

    uniform sampler2D u_cameraTexture; // 배경 (카메라)
    uniform sampler2D u_screenTexture; // 전경 (PPT 화면)
    
    uniform vec3 u_keyColor;   // 빼낼 색상 (예: 녹색)
    uniform float u_tolerance; // 감도 범위

    void main() {
        // 현재 픽셀 좌표의 카메라 색상과 PPT 색상을 가져옵니다.
        vec4 bgColor = texture2D(u_cameraTexture, v_texCoord);
        vec4 fgColor = texture2D(u_screenTexture, v_texCoord);

        // PPT 픽셀의 RGB와 지정된 크로마키 색상의 차이를 계산 (유클리드 거리 측정)
        float diff = distance(fgColor.rgb, u_keyColor);

        // smoothstep을 사용하여 크로마키 경계선을 부드럽게 블렌딩 (계단 현상 방지)
        // 거리가 tolerance 범위보다 작으면 투명(0), 크면 불투명(1)
        float alpha = smoothstep(u_tolerance - 0.1, u_tolerance + 0.1, diff);

        // 최종 출력 픽셀 계산: 전경(PPT)의 투명도(alpha)에 따라 배경(카메라)과 혼합
        gl_FragColor = mix(bgColor, fgColor, alpha);
    }
`;

// 셰이더 컴파일 유틸리티 함수
function createShader(gl, type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        console.error('셰이더 컴파일 오류:', gl.getShaderInfoLog(shader));
        gl.deleteShader(shader);
        return null;
    }
    return shader;
}

const vertexShader = createShader(gl, gl.VERTEX_SHADER, vertexShaderSource);
const fragmentShader = createShader(gl, gl.FRAGMENT_SHADER, fragmentShaderSource);

// WebGL 프로그램 생성, 셰이더 부착 및 링크
const program = gl.createProgram();
gl.attachShader(program, vertexShader);
gl.attachShader(program, fragmentShader);
gl.linkProgram(program);

if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    console.error('프로그램 링크 오류:', gl.getProgramInfoLog(program));
}
gl.useProgram(program);

// 화면 전체를 덮는 2개의 삼각형(사각형) 정점 데이터 설정 (x, y)
const positionBuffer = gl.createBuffer();
gl.bindBuffer(gl.ARRAY_BUFFER, positionBuffer);
gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([
    -1.0, -1.0,
     1.0, -1.0,
    -1.0,  1.0,
    -1.0,  1.0,
     1.0, -1.0,
     1.0,  1.0
]), gl.STATIC_DRAW);

const positionLocation = gl.getAttribLocation(program, 'a_position');
gl.enableVertexAttribArray(positionLocation);
gl.vertexAttribPointer(positionLocation, 2, gl.FLOAT, false, 0, 0);

// 텍스처 좌표 데이터 설정 (u, v)
const texCoordBuffer = gl.createBuffer();
gl.bindBuffer(gl.ARRAY_BUFFER, texCoordBuffer);
gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([
    0.0, 0.0,
    1.0, 0.0,
    0.0, 1.0,
    0.0, 1.0,
    1.0, 0.0,
    1.0, 1.0
]), gl.STATIC_DRAW);

const texCoordLocation = gl.getAttribLocation(program, 'a_texCoord');
gl.enableVertexAttribArray(texCoordLocation);
gl.vertexAttribPointer(texCoordLocation, 2, gl.FLOAT, false, 0, 0);

// 비디오 프레임을 담을 텍스처 생성 유틸리티 함수
function createTexture(gl) {
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    // 텍스처 크기가 2의 거듭제곱이 아니어도 작동하도록 설정 (비디오 비율 지원)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    return texture;
}

const cameraTexture = createTexture(gl);
const screenTexture = createTexture(gl);

// Uniform 변수의 위치를 캐싱
const uCameraTextureLocation = gl.getUniformLocation(program, 'u_cameraTexture');
const uScreenTextureLocation = gl.getUniformLocation(program, 'u_screenTexture');
const uKeyColorLocation = gl.getUniformLocation(program, 'u_keyColor');
const uToleranceLocation = gl.getUniformLocation(program, 'u_tolerance');

// === 5. 메인 렌더링 루프 (매 프레임마다 실행됨) ===

function render() {
    // 캔버스 크기를 브라우저 내부 해상도와 동기화
    gl.viewport(0, 0, gl.canvas.width, gl.canvas.height);
    
    // 배경을 검은색으로 지웁니다
    gl.clearColor(0.0, 0.0, 0.0, 1.0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    // 1. 카메라 비디오 프레임을 첫 번째 텍스처 슬롯(TEXTURE0)에 업로드
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, cameraTexture);
    if (isCameraActive && cameraVideo.readyState >= 2) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, cameraVideo);
    } else {
        // 비디오가 없을 땐 기본 검은 화면 업로드
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
    }
    gl.uniform1i(uCameraTextureLocation, 0);

    // 2. PPT 화면 비디오 프레임을 두 번째 텍스처 슬롯(TEXTURE1)에 업로드
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, screenTexture);
    if (isScreenActive && screenVideo.readyState >= 2) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, screenVideo);
    } else {
        // 비디오가 없을 땐 완전 투명한 픽셀 업로드 (크로마키 적용되어 투명해짐)
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 0]));
    }
    gl.uniform1i(uScreenTextureLocation, 1);

    // 3. UI에서 조작한 크로마키 설정값(색상, 감도)을 셰이더로 전달
    gl.uniform3fv(uKeyColorLocation, keyColor);
    gl.uniform1f(uToleranceLocation, tolerance);

    // 4. 실제로 사각형을 그리면서 셰이더 연산 실행 (GPU 병렬 처리)
    gl.drawArrays(gl.TRIANGLES, 0, 6);

    // 모니터 주사율(일반적으로 60fps)에 맞춰 다음 프레임 예약
    requestAnimationFrame(render);
}

// 렌더링 루프 시작
requestAnimationFrame(render);
