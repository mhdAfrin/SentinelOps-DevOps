pipeline {
  agent { label 'rootless-docker' }

  options {
    disableConcurrentBuilds()
    timestamps()
  }

  environment {
    IMAGE_TAG = "${env.GIT_COMMIT ? env.GIT_COMMIT.take(7) : 'local'}"
    PREV_TAG_FILE = "${env.WORKSPACE}/.last_good_tag"
  }

  stages {
    stage('Preflight & Docker Check') {
      steps {
        sh '''
          whoami
          docker context show
          docker info >/dev/null
          docker ps >/dev/null
        '''
      }
    }

    stage('Install & Lint Frontend') {
      steps {
        dir('frontend') {
          sh 'npm ci'
          sh 'npm run lint'
          sh 'npm run build'
        }
      }
    }

    stage('Install & Test Backend') {
      steps {
        dir('backend') {
          sh 'npm ci'
          sh 'npm test'
        }
      }
    }

    stage('Build & Tag Commit-SHA Images') {
      steps {
        sh '''
          docker build -t sentinelops-backend:${IMAGE_TAG} ./backend
          docker build -t sentinelops-frontend:${IMAGE_TAG} ./frontend
          docker images --digests | grep sentinelops- || true
        '''
      }
    }

    stage('Deploy & Smoke Test') {
      steps {
        sh '''
          docker compose -f compose.yaml up -d --build
          for i in $(seq 1 20); do
            if curl -fsS http://127.0.0.1:${APP_PORT:-8081}/api/status && curl -fsS http://127.0.0.1:${APP_PORT:-8081}/api/ready; then
              echo "Smoke check passed."
              exit 0
            fi
            sleep 3
          done
          echo "Smoke check failed!"
          exit 1
        '''
      }
    }

    stage('Gate Production/Demo Promotion') {
      steps {
        input message: "Promote SentinelOps ${IMAGE_TAG} to demo environment?", ok: 'Promote'
        sh '''
          echo "${IMAGE_TAG}" > "${PREV_TAG_FILE}"
          echo "Promoted ${IMAGE_TAG}"
        '''
      }
    }
  }

  post {
    failure {
      echo 'Pipeline failed. Promotion aborted; prior good image tag remains available for rollback.'
    }
  }
}
