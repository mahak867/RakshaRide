cd "$(dirname "$0")"
SPP=20 python3 shots.py run B A
STEP=2 SPP=20 python3 shots.py run D
SPP=20 python3 shots.py run F C1 C2 E
STEP=2 SPP=20 python3 shots.py run L
SPP=20 python3 shots.py run E2
echo ALLDONE
